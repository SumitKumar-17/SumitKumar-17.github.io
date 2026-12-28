---
title: "SQLite, fsync, and the Path from 300 TPS to a Million"
date: 2026-09-27
topic: "Technology"
lead: >-
  A 3 ms SQLite commit is mostly waiting for the disk. Here is where the wait
  comes from, and how one benchmark went from 338 to a million per second.
---

You are moving money between two rows of an `accounts` table. Take from one, add
to the other, never go below zero.

Run that in a loop on SQLite with its default settings. In the benchmark from
[this video](https://www.youtube.com/watch?v=vOEL_pHFYK0), it managed 338
transactions per second.

That is about 3 ms each. It doesn't sound like much, but for a CPU it is an age.
What is it waiting for?

![SQLite rollback-journal commits protect the main database by syncing backup pages before overwriting data, while WAL commits append changes first and checkpoint them back later.](/assets/images/writing/sqlite-commit-paths.png)

## Saved is not the same as written

When SQLite calls `write`, the operating system can keep the bytes in memory and
return at once. Nothing is on the disk yet. Lose power now and the data is gone,
even though your program was told it succeeded.

`fsync` is the stronger request: don't return until the data is really stored.
This is the D in ACID, durability, and it is slow on purpose.

In the video, forcing a sync after every block on a local SSD took about 0.6 ms.
So one sync doesn't explain 3 ms. There must be more than one.

## Why one commit costs four syncs

SQLite stores data in fixed-size pages. One transaction can change several.

Suppose it wrote them straight into the database file and the machine died
halfway. The file would be half old and half new.

So by default SQLite first copies the old pages into a separate **rollback
journal**. If something goes wrong, it copies them back.

Each step has to be on disk before the next is safe, so SQLite syncs:

1. the journal's contents
2. the directory entry, so the journal file itself survives
3. the journal header
4. the changed pages in the database

Four syncs for one commit. That matches the 3 ms.

## Fix 1: write ahead

What if SQLite didn't need the backup copy at all?

With a [write-ahead log](/writing/wal), new changes are added to the end of a
separate file, and the database file isn't touched. Readers check the log first
and fall back to the database. Later, a **checkpoint** copies the changes
across.

```sql
PRAGMA journal_mode = WAL;
PRAGMA wal_autocheckpoint = 10000; -- example page threshold
```

The first line turns this on. The second sets how many pages the log may hold
before a checkpoint runs. The default is 1,000, and 10,000 is a higher value
suited to a write-heavy benchmark.

The benchmark rose to about 1,100 transactions per second. Good, but that is
roughly 3 times, not the 10 or 20 times often claimed for WAL. Each commit still
waits for one sync.

## Fix 2: promise a little less

SQLite lets you choose how careful to be.

```sql
PRAGMA synchronous = FULL;
PRAGMA synchronous = NORMAL;
PRAGMA synchronous = OFF;
```

- `FULL` waits for the sync on every commit. A confirmed transaction survives a
  power cut.
- `OFF` hands the data to the operating system and moves on. The benchmark hit
  about 100,000 per second, but a crash or power cut can lose data and even
  corrupt the database.
- `NORMAL`, with WAL, syncs at checkpoints and not on every commit. The database
  stays intact, but a power cut can lose your latest transactions. It reached
  about 12,000 per second.

This is why benchmarks disagree. Some libraries, such as better-sqlite3, switch
to `NORMAL` when you enable WAL. Then you are not measuring WAL alone.

For a cache or a local queue, losing a few recent writes may be fine. For a
money ledger it is not.

## Fix 3: share the wait

If you can't skip the sync, can you make one sync cover many transactions?

Collect requests in memory and commit them together. Close the batch when it is
full or after a short timer, say 5 ms. This is **group commit**.

![Group commit collects concurrent requests into an in-memory queue, closes the batch by size or timeout, and pays one durable commit for many logical transfers.](/assets/images/writing/sqlite-group-commit.png)

```sql
BEGIN;
-- execute each queued money transfer here
COMMIT;
```

Everything between `BEGIN` and `COMMIT` shares one sync.

With batches of 10, a 5 ms window and 20 requests in flight, the benchmark
reached about 5,500 per second. That test kept enough work waiting to fill every
batch. In real traffic, a long timer adds delay when things are quiet, and a
short one sends half-empty batches.

Your application also has more to do. The batch succeeds or fails as one, so you
have to match results to requests, handle a broken constraint, and decide how
long a user may wait in the queue.

## A million per second

Keep raising the batch size and, at about 28,000, the benchmark reached a
million transactions per second.

Now there are only about 35 commits a second. At 0.6 ms each, that is 21 ms of
waiting on the disk. The other 979 ms is the CPU working.

So the limit has moved. This is **Amdahl's Law**: once you shrink one cost, the
others decide your speed. On the benchmark's 5.4 GHz processor, that leaves
about 5,300 cycles per transaction to find pages, walk B-trees and update rows.

## Before you quote the number

The benchmark measured database writes and little else. A real application also
parses requests, checks input, handles JSON, runs business logic and logs. That
takes the same CPU. Usually you spread that work over several cores and feed one
writer.

The `PRAGMA` settings are SQLite's own. PostgreSQL and MySQL use other names and
work differently inside. Network storage or copying across zones can make one
sync much slower.

The idea carries over. A durable commit waits for storage. A log means less to
wait for. Group commit shares the wait.

Source:
[the video this benchmark comes from](https://www.youtube.com/watch?v=vOEL_pHFYK0).
