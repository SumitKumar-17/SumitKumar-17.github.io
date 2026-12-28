---
title: "Deconstructing a Masterclass: Postgres 42,000x Slower"
date: 2025-08-04
topic: Technology
lead: >-
  Jacob Jackson made Postgres 42,000 times slower using only its configuration
  file. Here is what each setting he broke normally does for you.
---

I just came across an absolutely brilliant and hilarious blog post by Jacob
Jackson titled
["Making Postgres 42,000x slower because I am unemployed"](https://byteofdev.com/posts/making-postgres-slow/).
Performance tuning is usually a struggle for marginal gains. He goes the other
way and sets out to destroy a database's performance, and the only thing he
allows himself to touch is `postgresql.conf`. He can't delete an index or
throttle the CPU, and the database still has to finish at least one transaction
in a reasonable time.

I was drawn to it because of my own interest in databases, and it turned out to
be a masterclass in reverse-engineering performance. A setting can only hurt you
this badly if it controls something important, so each step of the sabotage
points at a part of Postgres that is quietly keeping your queries fast.

In this post I go through his major tweaks in order. For each one we'll look at
what the setting normally does, why breaking it hurts, and what that says about
running Postgres well.

## The setup and the scoreboard

Jackson's test machine has a Ryzen 7950X and 32GB of RAM. The workload is TPC-C,
a standard benchmark that imitates an order processing system, with 128
warehouses and 100 connections. He starts from a lightly tuned server that
manages 7,082 transactions per second (TPS), and each step keeps the damage from
the previous ones.

| Step                           | TPS afterwards                          |
| ------------------------------ | --------------------------------------- |
| Baseline                       | 7,082                                   |
| Shrink the cache to 8MB        | 1,052                                   |
| Shrink it further, to 2MB      | 485                                     |
| Make autovacuum run constantly | 293                                     |
| Make the write-ahead log worse | 98                                      |
| Stop the planner using indexes | 0.87                                    |
| Send I/O through one worker    | 11 transactions finished in 120 seconds |

The settings attack different parts of the server, so it helps to have a map
before we start breaking things.

![Map of Postgres: a query goes through the planner, the buffer cache and the I/O workers to disk, while autovacuum and the write-ahead log work alongside, each labelled with the setting that sabotages it](/assets/images/writing/postgres-slower-settings.svg)

To see the mechanisms up close, we'll use a much smaller example next to his
benchmark: a table called `orders` with one million rows and an index on
`customer_id`, on Postgres 18. The table takes 142MB, which is 18,182 pages of
8kB each. Every customer has 20 orders, scattered across the table.

> Note: the database files for this small example sat in a RAM-backed directory,
> so its timings say nothing about real disks. The page counts and log sizes are
> the numbers to look at.

## Destroying the cache

Postgres never works on a table file directly. It copies the 8kB page it needs
into a shared area of memory called the **buffer cache**, works on it there, and
keeps it around in case somebody needs it again. `shared_buffers` sets how big
that area is. Jackson's baseline gives it 10GB, and his first move is to cut it
to 8MB, which is room for only 1,024 pages.

Our `orders` table shows what that does. Here are 20,000 lookups of random
customers, first with a 512MB cache that holds the whole table, then with 8MB:

```
shared_buffers = 512MB
  hit   | read | hit_pct
--------+------+---------
 459999 |    3 |  100.00

shared_buffers = 8MB
  hit  |  read  | hit_pct
-------+--------+---------
 62118 | 397884 |   13.50
```

The queries asked for the same number of pages both times. With the small cache,
though, almost every page had been thrown out by the time it was wanted again,
so Postgres had to ask the operating system for it 397,884 times. In Jackson's
benchmark the hit rate fell from 99.90% to 70.52%, which sounds survivable until
you turn it around: the misses went from 1 in 1,000 to about 3 in 10. Read calls
rose almost 300 times.

A miss doesn't always mean a trip to the physical disk, because the operating
system keeps its own cache of file data. That softens the blow, but each miss
still costs a system call and a copy, plus the work of evicting another page to
make space.

There is also a floor. A page has to be **pinned** in the cache while a query is
using it, and a pinned page can't be evicted. The lowest value Postgres accepts
is 128kB, or 16 pages. With that and 20 clients, our example fails outright:

```
ERROR:  no unpinned buffers available
```

Jackson hit the same wall and found that about 2MB was the least his benchmark
could live with. The lesson for a healthy server is to watch the hit rate and
ask whether the **working set**, the pages your queries touch again and again,
fits in memory. The default is only 128MB, so this is often the first setting
worth raising.

## Weaponizing background work

With the cache gone, the next target is work that no user asked for. When you
update or delete a row, Postgres leaves the old version in the table, because
another transaction may still need to see it. Those dead versions pile up, and
**autovacuum** is the background process that clears them out. It also refreshes
the statistics the planner relies on, through a companion job called analyze.

Normally it is careful about when it runs. It wakes up every minute
(`autovacuum_naptime`), and it vacuums a table only when the dead rows pass a
threshold: 50 rows plus 20% of the table. For our million row `orders` table
that is about 200,050 dead rows. It also paces itself. Each page it touches adds
to a running cost, and when the total reaches `vacuum_cost_limit` it sleeps for
a moment so that your queries can use the disk.

Jackson removes all of that restraint. The nap becomes one second, the
thresholds and scale factors drop to zero or one, and the page costs become zero
so the pause never comes. To see how much busywork the scheduling part creates,
we can run `pgbench`, the small benchmark that ships with Postgres, at a steady
500 transactions per second for a minute and count the vacuums on its tables:

| Table              | Default settings | Nap of 1s, thresholds near zero |
| ------------------ | ---------------- | ------------------------------- |
| `pgbench_accounts` | 0                | 53                              |
| `pgbench_branches` | 1                | 40                              |
| `pgbench_tellers`  | 1                | 37                              |

The accounts table has a million rows and went from no vacuums to nearly one per
second. Each of those runs finds very little to clean, yet it still reads pages
and pushes other pages out of the cache. When the cache is already down to 2MB,
that hurts twice.

It would be easy to conclude that autovacuum is a nuisance, and turning it off
is a classic mistake. Without it, dead rows accumulate, tables and indexes
bloat, and every scan reads more pages to find the same data. Large, busy tables
often need it to run _more_ often than the default, since 20% of a huge table is
a lot of dead rows. What Jackson shows is the far end of that dial, where the
cleaning costs more than the mess.

## Making writes inefficient

Reads are now slow and the background is noisy, which leaves writes. Postgres
doesn't write a changed table page to disk when you commit. It appends a short
description of the change to the **write-ahead log** (WAL) and flushes that,
because one sequential append is much cheaper than updating pages all over the
disk. If the server crashes, it replays the log.

The log can't grow forever, so every so often a **checkpoint** writes all the
changed pages to their real files, after which the older log is no longer needed
for crash recovery. By default that happens every five minutes, or sooner if the
log approaches `max_wal_size`, which is 1GB. The work is also spread out over
most of the interval to avoid a burst.

Jackson sets `max_wal_size` to 32MB, `checkpoint_timeout` to its minimum of 30
seconds, and turns the spreading off. His logs show checkpoints less than a
second apart. A page that is updated a hundred times between two checkpoints
needs one write to the table file, but with a checkpoint after every few updates
it gets written over and over.

There is a second cost that is easier to miss. A crash in the middle of writing
an 8kB page can leave it half old and half new. To be able to repair that,
Postgres copies the _entire page_ into the log the first time it changes after
each checkpoint. More checkpoints mean more first times. This is `pgbench`
running the same 100,000 transactions with the default checkpoint settings, then
with those changes (and `min_wal_size` at 32MB as well):

|                       | Default | 32MB of WAL, no spreading |
| --------------------- | ------- | ------------------------- |
| Checkpoints           | 0       | 23                        |
| Full pages in the log | 19,142  | 91,135                    |
| Total size of the log | 187MB   | 745MB                     |

The application did identical work and the log came out four times bigger. He
also piles on settings that add extra logging or force more frequent flushes,
such as `wal_level = logical` and a slower `wal_sync_method`, and ends up at 98
TPS.

Read backwards, this is standard advice for a write-heavy server: give
`max_wal_size` enough room that checkpoints are triggered by the timer. The
price is a longer recovery after a crash, because there is more log to replay.

## Tricking the query planner

So far every query has still been doing sensible work, only slowly. The next
step makes Postgres choose the wrong work, without deleting a single index.

Before running a query, the **planner** lists the ways it could be executed,
estimates a cost for each and picks the cheapest. The costs are in made-up
units. Reading one page as part of a sequential scan costs 1 (`seq_page_cost`),
and fetching a page from a random position costs 4 (`random_page_cost`). An
index lookup jumps around the table, so it pays the random price, but it needs
so few pages that it usually wins. For one customer in our `orders` table, with
the output trimmed to the interesting lines:

```
Bitmap Heap Scan on orders  (cost=4.58..82.84 rows=20 width=119)
  Recheck Cond: (customer_id = 4242)
  Buffers: shared hit=23
  ->  Bitmap Index Scan on orders_customer_idx
        Index Cond: (customer_id = 4242)
```

That is 23 pages in total: 3 from the index and 20 from the table. Now we set
`random_page_cost` to `1e300`, as Jackson does, and ask again (with parallel
query turned off to keep the plan simple):

```
Seq Scan on orders  (cost=0.00..30682.00 rows=20 width=119)
  Filter: (customer_id = 4242)
  Rows Removed by Filter: 999980
  Buffers: shared hit=18182
```

Postgres read all 18,182 pages and discarded 999,980 rows to return the same 20.
Nothing is broken here. The planner compared 30,682 with a number that has 300
zeros and made the correct choice given what it was told.

Jackson raises `cpu_index_tuple_cost` in the same way, and has to put
`shared_buffers` back up to 8MB because all those table scans need more pinned
pages. This step takes him from 98 TPS to 0.87, by far the largest proportional
drop up to this point. It also combines badly with the first step, since a cache
of 1,024 pages is no help to a query that reads a whole table.

The everyday version of this mistake is much smaller and more common. The
default of 4 dates from spinning disks, where moving the head was slow. On an
SSD the gap between random and sequential reads is narrower, so many people
lower the value to somewhere near 1.1. If Postgres ignores an index you expected
it to use, run `EXPLAIN` and check the row estimates and these costs before
blaming the index.

## Creating an I/O bottleneck

Every query is now reading entire tables through a tiny cache, so the final step
is to narrow the pipe those reads go through. Postgres 18 added asynchronous
I/O. With `io_method = worker`, which is the default, a query can hand its reads
to a pool of background worker processes and carry on while they are fetched.
`io_workers` sets the size of that pool, and it defaults to 3.

Jackson sets it to 1. A hundred connections, all scanning tables, now feed their
reads to a single overwhelmed process. In Postgres 18 this path covers reads
such as sequential scans, bitmap heap scans and vacuum, while ordinary writes
don't go through it. The planner trick is what makes it so effective, because it
turned nearly every query into the kind of scan that uses the workers.

After this, only 11 transactions completed across 100 connections in 120
seconds, leaving out the ones that failed from deadlocks. The article puts the
total slowdown at more than 42,000 times.

## Why the damage multiplies

The steps depend on one another. A small cache is tolerable if queries touch few
pages. Sequential scans are tolerable if the table is already in memory. A
single I/O worker is tolerable if there is little to read. Put together, each
one removes the thing that was hiding the cost of the others.

Real slowdowns often have the same shape. A table grows past the size of the
cache, or stale statistics push the planner to a different plan, and a query
that was fine for months suddenly reads a thousand times more pages. That is why
it pays to ask how much work a query is doing before changing any setting.
`EXPLAIN (ANALYZE, BUFFERS)` answers that directly, and it is how we saw 23
pages turn into 18,182.

There are limits to what you can take from this. The numbers belong to one
machine and one workload, and nobody runs a server with these values. Reversing
each setting won't make yours 42,000 times faster either, because most defaults
are already reasonable and a missing index or a bad query will usually matter
more.

Still, the final result is a staggering 42,000x slowdown from a text file, and
it's one of the best articles I've read on database internals precisely because
it approaches the problem from such a destructive angle. You learn a lot about
making Postgres fast by reading exactly how to make it slow. I strongly
recommend reading
[the original](https://byteofdev.com/posts/making-postgres-slow/), which has the
full list of all 32 settings he changed.
