---
title: CockroachDB - Notes from a SIGMOD Deep Dive
date: 2026-09-03
topic: Technology
lead: >-
  What happens when one Postgres in one city is no longer enough? Notes on how
  CockroachDB answers that, from preparing a class presentation.
---

Your database is one Postgres server in one city. It works.

Then the list of demands grows. European users' data has to stay in Europe
because of GDPR. Users in Australia complain that every query crosses an ocean.
And if that datacenter goes dark, everything stops.

One server can't fix any of these. It lives in one place.

CockroachDB is built for this. To your application it still looks like an
ordinary Postgres database. Underneath, it is something quite different.

I had to present it for CS60113, so I read the
[SIGMOD'20 paper](https://www.cockroachlabs.com/guides/sigmod-2020-cockroachdb-resilient-geo-distributed-sql-database/)
and followed Peter Mattis's QCon talk and a walkthrough by Nathan VanBenschoten.
Here is what stuck.

## One sorted list, cut into pieces

Under the SQL, the whole database is one big key-value store, sorted by key.

Too big for one machine, so it is cut into chunks of about 64 MiB called
**Ranges**. Think of a phone book split into volumes. One volume holds
"Aaronson" to "Dawson".

A Range that grows too big splits. Small ones merge. To scale, you add machines
and spread the volumes across them.

## Each piece keeps its own copies

One copy of a Range is a risk, so each Range has three. They agree with each
other using [Raft](/writing/raft).

Every Range runs its own Raft group, not one group for the whole cluster. With
three copies it can lose one and carry on, since two are still a majority.

One of the three is the **leaseholder**. Only it serves authoritative reads and
proposes writes. A read can then be answered without asking the other copies.

Where the copies go matters too. CockroachDB spreads them across disks, racks,
datacenters and regions. It moves busy Ranges apart so one machine isn't
overloaded. And it shifts leaseholders towards wherever the queries come from.

## Why the keys stay sorted

Many distributed stores hash keys to decide where they go. CockroachDB doesn't.

Keys stay in order, so a query like `WHERE id BETWEEN 100 AND 200` can read one
neighbouring stretch. SQL needs this. Each table row becomes a key-value pair,
with the key encoded so it sorts the same way the column does.

## The clock problem

This is the part I found most interesting.

Two machines write at nearly the same moment. Which came first? Their clocks
never agree perfectly.

Google's Spanner answers this with atomic clocks and GPS receivers in every
datacenter. CockroachDB assumes you have neither.

It uses a **Hybrid-Logical Clock**: ordinary time plus a counter. Each message
between machines pushes the clock forward, so if one event caused another, it
gets the later timestamp.

Some cases stay unclear, so each transaction carries an **uncertainty
interval**. Suppose it reads a value written so close to its own timestamp that
it can't tell which came first. It doesn't guess. It moves its timestamp past
that value and checks again.

## Transactions without waiting on locks

A transaction doesn't overwrite data straight away. It leaves a provisional
write, called an **intent**, pointing to a transaction record. The record says
`pending`, `staging`, `committed` or `aborted`.

When two transactions collide, one has its timestamp pushed forward instead of
simply being blocked. If nothing it already read has changed, it carries on at
the new time without restarting. That check is called a **read refresh**.

Waiting on the network is the real cost here, and two tricks cut it.

- **Write pipelining** sends writes that don't overlap without waiting for the
  earlier ones.
- **Parallel commits** merges two rounds of consensus (copy the writes, then
  copy the "committed" marker) into one, using the `staging` status.

In the paper's benchmark, throughput and latency stay nearly flat as a
transaction touches more secondary indexes, and so more Ranges. Classic
two-phase commit gets clearly worse on the same test.

## What your application sees

None of this. The SQL layer plans and runs queries without knowing where the
data is split. It speaks the Postgres protocol, so your drivers and ORMs work.

The planner does know about distance. If a reference table has a copy in three
regions, it reads the nearby one, much as it would choose between two indexes.

## Sources

- [The SIGMOD'20 paper](https://www.cockroachlabs.com/guides/sigmod-2020-cockroachdb-resilient-geo-distributed-sql-database/),
  by Taft, Sharif, Matei, VanBenschoten and others. The foundation for all of
  this.
- [Peter Mattis's QCon slides](/assets/pdf/cockroachdb/qcon_architecture_of_a_geo-distributed_sql_database.pdf),
  which walk through Ranges, replication and transactions.
- [My concept explainer](/assets/pdf/cockroachdb/CockroachDB_Concept_Explainer.pdf),
  with more on the clock and parallel commits.
- [My CS60113 slides](/assets/pdf/cockroachdb/CockroachDB_Presentation.pdf) and
  the [speaker script](/assets/pdf/cockroachdb/CockroachDB_Speaker_Script.txt).
