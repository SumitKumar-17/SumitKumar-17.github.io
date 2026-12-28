---
title: Why Your Database Has a Write-Ahead Log
date: 2026-09-05
topic: Technology
lead: >-
  A single row update can mean rewriting a dozen index pages. The write-ahead
  log is what lets a database say "saved" quickly and still be telling the truth
  after a crash.
---

Say you're updating one row in a table with a couple of indexes on it. It looks
like one write. In a database that stores its data in B+ trees, that single
`UPDATE` touches the table and also every index that covers a changed column,
and each of those can mean a random write to a completely different part of the
disk. If all of that has to finish before the client hears "saved", every write
in your app pays for a handful of scattered disk I/Os, one after another.

The usual summary of the fix is "the database writes to a log first". That is
right, but it sounds like extra work: how does writing _more_ make things
faster? The answer is one of those things that is obvious in hindsight once
you've seen it laid out, so let's follow one update all the way through,
including the part where the server dies in the middle.

## One update, many pages

Our example is a `users` table with an index on `name` and another on `email`.
User 38 is called don, and he changes his email from `d@l.e` to `d2@l.e`.

A database reads and writes its files in fixed size blocks called **pages**,
commonly 4 to 16 KB each. The row for user 38 lives in one page of the table.
His old email also appears in a page of the `email` index, and because an index
is sorted, the new email may belong in a different page of that index. The
`name` index can stay as it is, since the name didn't change. With ten indexes
on the column instead of one, there would be ten more trees to walk and ten more
places to write.

The simplest safe design would write all of those pages to disk and then answer
the client. It has two problems. It is slow, for the reason above. It also isn't
actually safe, because the power can fail after the table page is written and
before the index page is. Then the table says `d2@l.e`, the index says `d@l.e`,
and nothing on the disk tells you which one to believe.

## Change the pages in memory first

A database already keeps recently used pages in memory, in a **buffer pool**,
because going to disk for every read would be far too slow. So the first
improvement is to stop there. When the write comes in, the database still walks
each B+ tree, still loads the relevant leaf pages into memory, and still applies
the change. But it doesn't flush those pages to disk. It marks them **dirty**,
meaning that the copy in memory is newer than the one on disk, and moves on.

If the update touches ten indexes, that leaves ten dirty pages sitting in
memory, none of them written back yet. The work of writing them is deferred, and
it isn't avoided. Deferring helps, though, because the next update may well land
on the same page, and then one write to disk covers both.

This is fast, and now it is plainly unsafe. Cut the power and don's new email is
gone, although we told him it was saved. We need something on disk before we
answer, and it has to be cheaper than the pages.

## Write down the change before you answer

What we need on disk is only enough information to redo the work. So before it
says "committed", the database appends one compact record to the end of a file.
The record holds a sequence number, which table and row it is about, and just
the change itself: the old value and the new value, without a full copy of the
row. In our example it says something like this:

```text
101   users, row 38   email: d@l.e -> d2@l.e
```

That file is the **write-ahead log**, or WAL, and the name states the rule: the
log record must reach the disk _ahead_ of the pages it describes. The client
waits for that one sequential write and nothing else. Ten page updates have
collapsed into one physical write.

![How a write-ahead log defers B+ tree updates: dirty pages stay in the in-memory buffer while a single sequential WAL entry is committed to disk, and the tree pages are only flushed later on eviction or checkpoint](/assets/images/writing/wal.png)

The box at the top of the picture is the log, with our update as record 101. The
rows in red are the leaf pages that were changed in memory. The blue lines show
the walk down the tree to find them, which still happens for every write. What
the log removes is the need to write those red pages back before answering.

### Why appending is cheap

A good part of this comes from the hard drive era. A spinning disk has to move
an arm and wait for the platter before it can write somewhere new, so sequential
I/O was routinely ten times faster than random I/O, or more. That is most of why
WALs exist in the first place. SSDs erase a lot of that gap, but you still come
out ahead, simply because you did one write instead of several.

There is a second saving when the database is busy. The slow step is asking the
disk to confirm that the data is really stored (`fsync`), and one `fsync` covers
everything appended before it. If twenty transactions are waiting to commit,
their records can go out together and share a single confirmation. This is
called **group commit**.

> Note: "written" and "on disk" are different things. An ordinary write usually
> stops in the operating system's cache, which survives a crash of the database
> process and doesn't survive a power cut. A database that skips the `fsync` is
> faster, and may lose the last commits when the machine goes down.

## The pages get written back later

Dirty pages have to reach the disk eventually. There are two ways that happens.

The first is **eviction**. The buffer pool has a limited size, so when a new
page has to come in, an old one has to leave. If the old page is clean, it is
just dropped, because the disk already has the same contents. If it is dirty, it
must be flushed first, and somebody ends up waiting for that.

The second is a **checkpoint**, which does the same thing proactively. On a
schedule, or when the log reaches a certain size, the database goes through the
dirty pages and writes them out instead of waiting for memory pressure to force
it.

Checkpoints also solve a problem we've just created. The log gets a new record
for every change, and it can't grow forever. Once a checkpoint has confirmed
that a change is safely in the actual table and index pages, the part of the log
that described it is dead weight. The database reclaims that space for new
records, so the log stays bounded and is used over and over, like a ring.

## Pull the plug and see

During normal operation all of this is invisible. The reason for it shows up
when the server dies with dirty pages still in memory, because at that moment
the change exists in the log and nowhere else.

![Where the new email lives at each step. After commit it is in memory and in the log, while the tables on disk still have the old value. The crash wipes memory, the log survives, replay rebuilds the page, and a checkpoint finally updates the tables.](/assets/images/writing/wal-crash.svg)

We can watch this with SQLite, which has a WAL mode and keeps the log in a
separate file next to the database. This script sets up the table, makes the
update, and then kills its own process with `SIGKILL`, so that nothing gets a
chance to clean up:

```python
import os, signal, sqlite3

db = sqlite3.connect("shop.db", isolation_level=None)
db.execute("PRAGMA journal_mode = WAL")
db.execute("PRAGMA synchronous = FULL")
db.execute("CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT, email TEXT)")
db.execute("CREATE INDEX by_name ON users (name)")
db.execute("CREATE INDEX by_email ON users (email)")
db.execute("INSERT INTO users VALUES (38, 'don', 'd@l.e')")
db.execute("PRAGMA wal_checkpoint(TRUNCATE)")  # start with an empty log

db.execute("UPDATE users SET email = 'd2@l.e' WHERE id = 38")
print("committed", flush=True)
os.kill(os.getpid(), signal.SIGKILL)  # die before any checkpoint
```

After it dies, we look for the new email in both files:

```sh
$ python3 write.py
committed
$ grep -c 'd2@l.e' shop.db shop.db-wal
shop.db:0
shop.db-wal:2
```

The database file has never heard of `d2@l.e`. The client was told "committed",
and the only evidence on disk is in the log. To see how much depends on it, copy
`shop.db` somewhere else without its log and open the copy. Then open the
original:

```sh
$ mkdir alone && cp shop.db alone/
$ sqlite3 alone/shop.db "SELECT * FROM users"
38|don|d@l.e
$ sqlite3 shop.db "SELECT * FROM users"
38|don|d2@l.e
```

The copy has lost the update without any error or warning. The original found
its log, recovered from it, and returned what was promised. (This is also why
you shouldn't back up a live database by copying only its main file.) Killing a
process is gentler than cutting the power, but the recovery path is the same
one.

In general, a database that restarts after a crash replays the log forward from
the last checkpoint and applies each change that didn't make it into the pages,
until it is back in the state it had already told clients was committed.

## How real databases differ

Our record held an old value and a new value, which is the easiest version to
understand. Real systems make different choices about what goes in the log.

SQLite logs whole pages. The log in our experiment was 8,272 bytes: a 32 byte
header and two 4 KB pages, each with a 24 byte header of its own. Those two are
the table page and the `by_email` page. The `by_name` page isn't there, because
the name didn't change. Whole pages take more space than a small record, but
recovery is simple, since the newest copy of a page is the right one.

PostgreSQL writes compact records most of the time, and logs a full copy of a
page the first time it is changed after each checkpoint. The reason is the
**torn page**. A crash can interrupt the write of a page halfway, leaving half
new and half old bytes, and a small change can't be applied safely on top of
that. With a full copy in the log, the damaged page is simply replaced.

The old value has its uses too. A dirty page can be evicted while the
transaction that changed it is still running, so after a crash the disk may hold
changes that were never committed. Some databases use old values to undo them.
PostgreSQL doesn't have to, because it keeps old row versions in the table
itself and ignores the ones whose transaction never committed.

All of them also have to deal with the end of the log. The crash may have come
in the middle of an append, so the last record can be incomplete. Records carry
a checksum, and replay stops at the first one that doesn't add up. That is safe,
because a record that never fully reached the disk was never confirmed to
anyone.

## What you pay for it

The log isn't free. Every change is written twice, once to the log and once to
its page. Recovery takes time, and the further back the last checkpoint is, the
more there is to replay. Checkpointing more often shortens recovery and adds
write traffic during normal work, so the interval is a setting you tune and
never quite finish tuning. And a log on the same disk as the data won't help if
that disk is what fails. For that you need another copy on another machine,
which is often kept up to date by shipping it this same log.

Still, it is a very good trade. The database only has to write one small thing
before it can answer, and it can put everything else off until a better time,
because that one small thing is enough to rebuild the rest. Without it,
"committed" would just mean "in memory, probably", which is a promise you can't
actually keep.

Source: [this video walkthrough](https://www.youtube.com/watch?v=s3hKYMOpp3E),
which is where the B+ tree framing in the first diagram comes from.
