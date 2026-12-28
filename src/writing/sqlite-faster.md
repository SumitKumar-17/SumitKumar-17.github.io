---
title: "SQLite, fsync, and the Path from 300 TPS to a Million"
date: 2026-09-27
topic: "Technology"
lead: >-
  A 3 ms SQLite commit is mostly time spent waiting for the disk. Once you can
  see where the fsyncs are, WAL mode, synchronous settings and batching become
  different ways to spend the same I/O budget.
---

Say you are moving money between two rows in an `accounts` table. One
transaction debits one account, credits the other, and refuses to let a balance
go below zero. Run that in a loop against SQLite with its default settings and,
in the benchmark from [this video](https://www.youtube.com/watch?v=vOEL_pHFYK0),
you get 338 transactions per second. Divide 1,000 ms by 338 and each transfer
costs just under 3 ms.

Three milliseconds is nothing to a person, but a CPU gets through millions of
cycles in that time, and changing two integers doesn't need millions of cycles.
The usual advice is to turn on WAL mode and move on. That helps, but it doesn't
tell you what the database was waiting for, how much WAL can give you, or what
you may have quietly given up to get it.

So we will follow this one transfer all the way. First we count what a default
commit does, then we remove the waiting one piece at a time, until the same
benchmark reaches a million transfers per second and the disk is no longer the
problem. The throughput numbers are all from the video. The system call traces
are ones you can reproduce with `sqlite3` and `strace`.

## What a commit is waiting for

Here is the table and the transfer, saved as `setup.sql` and `transfer.sql`:

```sql
CREATE TABLE accounts (
  id      INTEGER PRIMARY KEY,
  balance INTEGER NOT NULL CHECK (balance >= 0)
);
INSERT INTO accounts VALUES (1, 50000), (2, 50000);
```

```sql
BEGIN;
UPDATE accounts SET balance = balance - 100 WHERE id = 1;
UPDATE accounts SET balance = balance + 100 WHERE id = 2;
COMMIT;
```

When SQLite wants to save the result it calls `write`. The operating system can
accept those bytes into its own page cache, which is ordinary memory, and return
before the storage device has made anything persistent. If the power goes at
that moment, the application has already seen success, but the data may be gone.

**fsync** is the stronger request. It says: do not return until the earlier
writes to this file are on durable storage. That is what the D in ACID rests on,
and it is slow because the program has to stand still while a physical device
finishes its work.

How slow? A `dd` test in the video forced a sync after every block on a local
SSD and measured roughly 0.6 ms per block. That is a long wait, but it is still
only a fifth of the 3 ms we are trying to explain. Either something else is
slow, or one commit is paying for more than one sync.

## Counting the syncs in one transfer

We don't have to guess, because `strace` prints the system calls a process
makes. This runs the transfer on a fresh database in the default mode and shows
only the writes, syncs and deletes:

```sh
sqlite3 bank.db < setup.sql
strace -y -s 0 -e trace=pwrite64,fdatasync,fsync,unlink \
  sqlite3 bank.db < transfer.sql
```

With the long directory path shortened to `.`, the output is:

```
pwrite64(4<bank.db-journal>, ""..., 512, 0) = 512
pwrite64(4<bank.db-journal>, ""..., 4, 512) = 4
pwrite64(4<bank.db-journal>, ""..., 4096, 516) = 4096
pwrite64(4<bank.db-journal>, ""..., 4, 4612) = 4
pwrite64(4<bank.db-journal>, ""..., 4, 4616) = 4
pwrite64(4<bank.db-journal>, ""..., 4096, 4620) = 4096
pwrite64(4<bank.db-journal>, ""..., 4, 8716) = 4
fdatasync(4<bank.db-journal>) = 0
fdatasync(5<.>) = 0
pwrite64(4<bank.db-journal>, ""..., 12, 0) = 12
fdatasync(4<bank.db-journal>) = 0
pwrite64(3<bank.db>, ""..., 4096, 0) = 4096
pwrite64(3<bank.db>, ""..., 4096, 4096) = 4096
fdatasync(3<bank.db>) = 0
unlink("bank.db-journal") = 0
```

There are four syncs. (`fdatasync` is a close relative of `fsync` that may skip
metadata, such as timestamps, that isn't needed to read the data back. The
waiting is the same.) Notice also that most of the traffic goes to a file we
never asked for, `bank.db-journal`, and that `bank.db` itself is only touched
near the end.

### Why the journal exists

SQLite stores the database in fixed-size pages, 4,096 bytes here, and one
transaction can dirty several pages scattered across the file. Suppose it wrote
those pages straight into `bank.db` and the machine died halfway through. The
file would hold a mix of old and new state, perhaps with the debit saved and the
credit lost, and nothing on disk would say which pages were which.

The default mode avoids this with a **rollback journal**. Before overwriting
anything, SQLite copies the original, unmodified pages into a separate file. If
the commit fails midway, the next process to open the database finds the
journal, copies the old pages back, and the transfer never happened.

### Why it takes four waits

The backup only helps if it is safely on disk before the overwrite starts, and
that ordering is what each sync in the trace is buying:

1. **Journal contents.** The old pages must be durable before we destroy the
   only other copy of them.
2. **Directory entry.** The journal is a new file, and its name lives in the
   directory. Without syncing the directory, a power cut could leave us with the
   journal's data but no file by that name.
3. **Journal header.** The 12-byte write fills in how many pages the journal
   holds. SQLite does this only after the pages are durable, so a half-written
   journal is never mistaken for a complete one.
4. **Database pages.** The new balances must be durable before the journal is
   deleted, because deleting the journal is what commits the transaction.

![Timeline of one commit in each mode: the rollback journal needs four syncs across the journal, the directory and the database file, while WAL needs one sync on the log and leaves the database file for a later checkpoint](/assets/images/writing/sqlite-faster-sync-timeline.svg)

Four waits of about 0.6 ms is 2.4 ms, and with the other work around them that
lines up with a transaction of roughly 3 ms and a few hundred transactions per
second. The exact order of files is SQLite's own. The rule underneath is
broader: if a database promises that a commit survives power loss, somewhere on
the path to "committed" it has to wait for storage to answer.

The question, then, is whether it has to wait four times.

## Write the new pages somewhere else

Three of the four syncs exist to protect the old pages, and the old pages only
need protecting because we are about to overwrite them. If we stop overwriting
them during the commit, that work goes away.

This is what a [write-ahead log](/writing/wal) does. SQLite leaves `bank.db`
alone and appends the new versions of the changed pages to a second file,
`bank.db-wal`. A crash halfway through an append leaves an incomplete record at
the end of the log, which SQLite detects by its checksum and ignores, and the
database file was never at risk.

![SQLite rollback-journal commits protect the main database by syncing backup pages before overwriting data, while WAL commits append changes first and checkpoint them back later.](/assets/images/writing/sqlite-commit-paths.png)

Readers now have two places to look. If a newer version of a page exists in the
WAL, SQLite uses it, and otherwise it reads the page from the main file. The
main file catches up later in a **checkpoint**, when the pages in the WAL are
copied back into the database.

```sql
PRAGMA journal_mode = WAL;
PRAGMA wal_autocheckpoint = 10000; -- example page threshold
```

These are SQLite `PRAGMA` commands and not standard SQL. The first switches the
database from rollback-journal mode to WAL mode. The second sets how large the
WAL may grow, in pages, before SQLite checkpoints it automatically. The default
threshold is 1,000 pages, and 10,000 is just an example of raising it for a
write-heavy benchmark.

A checkpoint still has to sync data, but it doesn't run on every transaction, so
its cost is spread across all the commits since the last one. Raising the
threshold spreads it further, at the price of a bigger log on disk and more of
it for readers to consult.

### What WAL gives you, and what it doesn't

With WAL and a high checkpoint threshold, the benchmark rose to about 1,100
transactions per second. That is a real improvement, and it is about what the
trace would lead you to expect. In `FULL` synchronous mode, each committed
transaction still waits for one sync on the WAL. Going from four syncs to one
gives roughly a 3x gain in this setup, a long way from the 10x or 20x sometimes
credited to WAL alone.

So where do those larger numbers come from? Usually from a second setting that
changed at the same time.

## The setting that changes the promise

SQLite lets you choose how much durability you want to wait for:

```sql
PRAGMA synchronous = FULL;
PRAGMA synchronous = NORMAL;
PRAGMA synchronous = OFF;
```

**FULL** is the conservative choice. In WAL mode every commit waits for its
sync, so a confirmed transaction is meant to survive a power failure, assuming
local storage that is honest about when data has been saved.

**OFF** goes to the other end. SQLite hands its data to the operating system
with `write` and lets the OS flush whenever it likes. The benchmark reached
about 100,000 transactions per second this way. If only your application
crashes, the OS still has the data. If the whole machine crashes or loses power,
you can lose transactions and be left with a corrupt database, because nothing
forced the writes to reach the disk in a safe order.

**NORMAL** is the useful middle ground in WAL mode. SQLite doesn't sync the WAL
on every commit, but it does sync around checkpoints, when WAL contents are
copied into the main database. The database stays structurally consistent, but a
sudden power loss can take back recent transactions that were reported as
committed and had not been synced yet. The benchmark reached about 12,000
transactions per second with WAL and `NORMAL`.

We can check that description by counting again. The sync column below comes
from `strace` on 100 transfers in each mode, after one warm-up transfer so that
creating the files isn't included. The throughput column is the video's:

| Journal mode | `synchronous` | Syncs for 100 transfers | Benchmark throughput |
| ------------ | ------------- | ----------------------- | -------------------- |
| `DELETE`     | `FULL`        | 400                     | 338 per second       |
| `WAL`        | `FULL`        | 100                     | about 1,100          |
| `WAL`        | `NORMAL`      | 0                       | about 12,000         |
| `WAL`        | `OFF`         | 0                       | about 100,000        |

`NORMAL` and `OFF` look the same here because 100 small transfers never fill the
log enough to trigger a checkpoint. In a longer run `NORMAL` would stop to sync
at each one, and `OFF` never would.

This is also why benchmark stories disagree. If a wrapper changes `synchronous`
to `NORMAL` when you enable WAL, and the video cites better-sqlite3 as an
example, then the result is no longer measuring WAL alone. It is measuring WAL
plus a weaker promise.

Whether the weaker promise is acceptable depends on the data. For a cache, a
local queue, or a product feature that can tolerate losing a few recent writes,
`NORMAL` may be a reasonable engineering choice. Our example moves money, and
for a financial ledger it probably isn't. We have to go back to `FULL`, and to
one sync per commit, and look for another way to go faster.

## Make one sync pay for many transfers

If we can't skip the sync, we can still choose how much work rides on it. A sync
that makes one transfer durable costs about as much as a sync that makes ten
durable, because most of the price is the round trip to the device. It is like a
bridge that charges per vehicle: ten people in ten cars pay ten tolls, and ten
people on a bus pay one.

So instead of committing each request as its own transaction, the application
collects incoming requests in memory and writes them as one database
transaction. The batch closes when it reaches a maximum size, or when a short
timer such as 5 ms expires, whichever comes first. This is **group commit**.

![Group commit collects concurrent requests into an in-memory queue, closes the batch by size or timeout, and pays one durable commit for many logical transfers.](/assets/images/writing/sqlite-group-commit.png)

```sql
BEGIN;
-- execute each queued money transfer here
COMMIT;
```

`BEGIN` starts one SQLite transaction, and `COMMIT` is the point where the
database must make it durable under the current journal and synchronous
settings. The individual transfers still execute one by one, but they share a
commit. Nobody is told "done" until that commit returns, so the promise to each
user is as strong as it was before.

The shape of this SQL carries over to other databases, though the locking
behavior, WAL implementation and durability settings around it will differ. In
SQLite, with WAL and `synchronous = FULL`, the same 100 transfers now look like
this:

| Batch size | Commits | Syncs | Writes to the WAL |
| ---------- | ------- | ----- | ----------------- |
| 1          | 100     | 100   | 200               |
| 10         | 10      | 10    | 20                |
| 100        | 1       | 1     | 2                 |

The last column shows a second saving. Both accounts live on the same page, so
100 separate commits write that page to the log 100 times, while one large
commit changes it 100 times in memory and logs only the final version. A real
table with many accounts would touch more pages per batch, but popular pages and
the upper levels of the B-tree still get this benefit.

### The timer is a trade-off

The first batching test in the video used a batch size of 10, a 5 ms window, and
20 requests in flight at once. Throughput rose to about 5,500 transactions per
second, five times the unbatched `FULL` result.

That number depends on having enough work waiting. The benchmark deliberately
kept twice as many requests in flight as fit in a batch, so batches filled
immediately and the timer hardly mattered. In a real service it does. If the
window is too long, a lone request on a quiet night sits in the queue for no
benefit. If it is too short, you send half-empty batches and give the throughput
back.

### One bad transfer in a good batch

Batching also changes what failure means. The database sees one transaction, so
by default the batch commits or rolls back as a unit. If one customer in a batch
of ten tries to spend money they don't have, the other nine shouldn't have to
care.

SQLite's savepoints handle this. A savepoint marks a place inside a transaction
that you can return to without abandoning the rest. Suppose both accounts start
with 500, and the second request asks for more than there is:

```sql
BEGIN;

SAVEPOINT transfer;          -- request A: move 100
UPDATE accounts SET balance = balance + 100 WHERE id = 2;
UPDATE accounts SET balance = balance - 100 WHERE id = 1;
RELEASE transfer;

SAVEPOINT transfer;          -- request B: move 900, more than is left
UPDATE accounts SET balance = balance + 900 WHERE id = 2;
UPDATE accounts SET balance = balance - 900 WHERE id = 1;
ROLLBACK TO transfer;        -- the application saw the error
RELEASE transfer;

COMMIT;
SELECT * FROM accounts;
```

```
Error near line 10: CHECK constraint failed: balance >= 0
1|400
2|600
```

Request B's credit had already been applied when its debit failed the `CHECK`.
Rolling back to the savepoint removed that credit, kept request A, and let the
batch commit. In application code, you would choose between `RELEASE` and
`ROLLBACK TO` depending on whether the statements succeeded.

The application still has to map results back to individual requests, report
constraint failures to the right caller, and decide how much queueing delay a
user should pay. The batching itself takes a few lines. Making it fit what your
product promises is usually the harder part.

## A million per second, and a new bottleneck

If ten transfers per sync is good, more should be better, and it is. Increasing
the batch size eventually pushed the benchmark to one million transactions per
second, at a batch size of about 28,000.

The scaling wasn't linear, and a little arithmetic shows why it couldn't be. At
a million transfers per second in batches of 28,000, the system commits only
about 35 times per second. With a 0.6 ms sync, that is roughly 21 ms of waiting
on the disk in every second. The other 979 ms is CPU work.

![How one second is spent at a batch size of about 28,000: roughly 21 ms waiting for about 35 syncs and 979 ms of CPU work, so removing the remaining syncs would gain only about 2 percent](/assets/images/writing/sqlite-faster-one-second.svg)

This is **Amdahl's Law** at work: speeding up one part of a job can only help as
much as that part contributed to the total. When we started, syncs were most of
each transaction, so removing them paid off well. Now they are about 2 percent
of the second, so even a disk with instant syncs would gain us only about 2
percent. The toll has become so cheap per passenger that the time goes into
loading and unloading the bus.

On the 5.4 GHz processor in the benchmark, 979 ms is roughly 5.3 billion cycles,
or about 5,300 cycles for each transfer. In those cycles SQLite has to find
pages, walk in-memory B-trees, check the constraint, update both balances and
execute the statements. To go much faster from here you would have to make that
work cheaper, and no durability setting will do it.

There is one more comparison worth making. `synchronous = OFF` never waits for
the disk at all, yet it stopped at about 100,000 per second, while large batches
with full durability reached ten times that. The sync can't be the reason, so
the difference has to be the other work that comes with every commit: taking and
releasing locks, starting and ending the transaction, and making the `write`
calls we counted earlier. Batching shares those costs too, which is why it can
beat a mode that gave up durability.

## What the benchmark leaves out

The million is a measurement of raw database writes. A real application also
parses HTTP requests, validates input, serializes and deserializes JSON, runs
business logic, logs, and talks to other services. All of that draws on the CPU
budget that the benchmark spent almost entirely inside SQLite.

SQLite allows only one writer at a time, so you can't fix this by adding more
writers. Keeping throughput high usually means spreading the surrounding work
over several cores and feeding a single writer efficiently. Expecting one core
to carry the whole request path at benchmark speed won't work.

A few details of the durability promise also deserve attention before you rely
on it:

- **The storage has to be honest.** `fsync` is only as good as the device's
  answer. If a drive or a virtualization layer reports success while the data is
  still in a volatile cache, no `PRAGMA` can help.
- **Rollback-journal mode has a small gap even at `FULL`.** Look at the end of
  the first trace: the journal is deleted, and the directory isn't synced
  afterwards. If power fails right then, the journal can reappear and SQLite
  will roll the last transaction back. The database stays consistent, but that
  commit is lost. `PRAGMA synchronous = EXTRA` adds the missing sync.
- **Checkpoints postpone work.** Whichever commit crosses the threshold runs the
  checkpoint, so it takes longer than its neighbours. Average throughput hides
  this, and a latency percentile will show it.

### Other databases, same wait

`journal_mode`, `synchronous` and `wal_autocheckpoint` are SQLite's own names.
PostgreSQL, MySQL and other engines expose different settings over different
internals. Some add MVCC for multiple writers, background checkpointers,
connection pools, replication or quorum commits. Network storage and replication
across availability zones can turn one local `fsync` into a very different wait,
because the answer now has to come back from another machine.

The underlying choices stay recognizable. A durable commit waits for durable
media unless you weaken the promise. A write-ahead log reduces how much has to
be written before you can stop waiting. Group commit spreads whatever wait
remains across more transactions. When you see a surprising database benchmark,
ask which of those three it used, and what happens to the last few transactions
if someone pulls the plug.

Source:
[the video these benchmark numbers come from](https://www.youtube.com/watch?v=vOEL_pHFYK0).
