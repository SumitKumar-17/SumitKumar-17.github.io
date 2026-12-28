---
title: Why Your Database Has a Write-Ahead Log
date: 2026-09-05
topic: Technology
lead: >-
  Saving one row can mean touching many places on disk. The write-ahead log lets
  a database say "saved" after writing just one of them.
---

You change one row in a table that has a few indexes. It feels like one write.

It isn't. The table is stored in a B+ tree, and so is every index. If the column
you changed is indexed, that index has to change too. Each of those pages can
sit in a different corner of the disk.

Now say the database writes all of them before it tells you "saved". Every
`UPDATE` in your app waits for several scattered disk writes, one after another.

That is slow. The fix is called a write-ahead log, or WAL.

![How a write-ahead log defers B+ tree updates: dirty pages stay in the in-memory buffer while a single sequential WAL entry is committed to disk, and the tree pages are only flushed later on eviction or checkpoint](/assets/images/writing/wal.png)

## Change the pages in memory

The database still walks the B+ tree and loads the pages it needs into memory.
It makes the change there.

What it doesn't do is write those pages back right away. It marks them
**dirty**, which means "newer than the copy on disk". If your update touches ten
indexes, you now have ten dirty pages in memory and none of them saved.

That is fast, and it is also dangerous. Pull the power cord and the change is
gone.

## Write down what you did

So before answering you, the database adds one small record to the end of a
file. The record holds a sequence number, the table and row, and what changed:
the old value and the new one.

That file is the log. Once the record is safely on disk, the database can say
"committed". You waited for one write instead of ten.

Appending to the end of a file is also the cheapest kind of write. On spinning
disks, writing in sequence was often ten times faster than jumping around. SSDs
close much of that gap, but one write still beats several.

## The pages get written later

Dirty pages don't stay in memory forever. They reach the disk in two ways.

- The database needs room in memory, so it throws a page out. A dirty page has
  to be written first. A clean one is just dropped.
- A **checkpoint** runs on a schedule and writes dirty pages out before memory
  forces the issue.

## The log can't grow forever

After a checkpoint, the changes are in the real table and index pages. The old
part of the log has done its job, so the database reuses that space. It works
like a ring.

## Why this survives a crash

On a normal day you never notice any of this.

Then the server dies with dirty pages still in memory. Those changes are not in
the tree. They are only in the log.

When the database starts again, it reads the log from the last checkpoint and
applies each change. It ends up in exactly the state it had promised you.

Without the log, "committed" would mean "in memory, probably".

Source: [this video walkthrough](https://www.youtube.com/watch?v=s3hKYMOpp3E),
which is where the B+ tree framing in the diagram comes from.
