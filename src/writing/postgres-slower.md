---
title: "Deconstructing a Masterclass: Postgres 42,000x Slower"
date: 2025-08-04
topic: Technology
lead: >-
  Jacob Jackson made Postgres 42,000 times slower using only its settings. It is
  a great way to learn how it works.
---

Most tuning posts fight for a few percent more speed. Jacob Jackson went the
other way.

In
["Making Postgres 42,000x slower because I am unemployed"](https://byteofdev.com/posts/making-postgres-slow/),
the goal is to ruin performance using only the configuration file. No deleted
indexes, no broken queries.

It works because every setting that can hurt you is one that normally helps you.

## How to ruin it

**Take away the cache.** `shared_buffers` is the memory Postgres uses to keep
pages close. Shrink it to the minimum and almost every query goes to disk.

**Make cleanup never stop.** Autovacuum clears out dead rows in the background.
Set it to run all the time and aggressively, and it competes with your queries.

**Make every write expensive.** Changes to the write-ahead log settings can
force constant checkpoints, each one flushing data to disk.

**Lie to the query planner.** `random_page_cost` tells the planner how expensive
a random read is. Set it absurdly high and Postgres decides reading the whole
table beats using an index, even though the index is still there.

**Squeeze the I/O.** Send all disk work through a single worker.

## Why read it

The end result is a slowdown of 42,000 times. You come away knowing what each of
these settings is for, because you have seen what happens when it goes wrong.

I care a lot about database internals, and this is one of the best things I've
read on them.
