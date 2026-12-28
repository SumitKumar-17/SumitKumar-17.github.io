---
title: CockroachDB - Notes from a SIGMOD Deep Dive
date: 2026-09-03
topic: Technology
lead: >-
  What does it take to spread one SQL database across three continents without
  the application noticing? I had to present CockroachDB in class, so I followed
  a single users table all the way down.
---

I spent a week going through CockroachDB's SIGMOD'20 paper,
["The Resilient Geo-Distributed SQL Database"](https://www.cockroachlabs.com/guides/sigmod-2020-cockroachdb-resilient-geo-distributed-sql-database/),
for a CS60113 class presentation. Alongside it I used Peter Mattis's QCon talk
on the same architecture and a walkthrough by Nathan VanBenschoten. Before that
I knew the buzzwords. Having to write the slides and a concept explainer forced
me to understand the architecture.

The usual one-line answer is that CockroachDB is "distributed Postgres". That
says nothing about how a table can live on many machines and still behave like
one table. So in this post we'll take one ordinary table, let it outgrow its
server, and fix each problem as it appears: where the rows go, how they survive
a crash, who gets to say what happened first, and how a transaction commits when
its data is on several machines.

## A users table that outgrows its server

Say you have this table in a single Postgres server in Virginia:

```sql
CREATE TABLE users (
  id     INT PRIMARY KEY,
  email  TEXT UNIQUE NOT NULL,
  name   TEXT NOT NULL,
  region TEXT NOT NULL
);
```

European users' data now has to stay in Europe because of GDPR. Users in
Australia wait for every query to cross an ocean. The table keeps growing
towards the limits of one machine, and if that datacenter goes dark, every user
everywhere is locked out.

A bigger server helps with size and nothing else, because all the other
complaints come from the data being in one place. Read replicas bring some reads
closer, but every write still goes to Virginia. You could split the table by
hand, but then your application has to know which database holds which user, and
keeping `email` unique across them becomes your job. We want the database to do
the splitting, and to keep acting like one database while it does.

## Cut the table into Ranges

To split a table we first need a simple view of what is in it. Underneath the
SQL, CockroachDB stores everything in one giant sorted key-value store. Each row
becomes a key-value pair whose key is built from the table and the primary key,
and each secondary index entry becomes a pair of its own. Written in a readable
form (the real keys are binary), one user looks like this:

```text
/users/primary/1042                       ->  asha@example.com, Asha, eu
/users/email_idx/asha@example.com         ->  1042
```

Once everything is one sorted list, splitting is just cutting. CockroachDB cuts
the list into contiguous chunks of about 64 MiB called **Ranges**. If the whole
database is an alphabetically sorted phone book, a Range is one physical volume
of it, say "Aaronson" to "Dawson". A volume that gets too fat is split in two,
and neighbours that shrink are merged. If we suppose 200 million users at 1 KiB
each, that is about 3,000 Ranges for the rows alone, and scaling out means
adding machines and moving some volumes onto the new shelves.

> **Note:** 64 MiB is the figure in the paper. Current versions let a Range grow
> to 512 MiB by default.

Many distributed stores decide where a row goes by hashing its key, which
spreads data evenly but scatters neighbours. CockroachDB deliberately avoids
that and keeps the keys in order. A query like `WHERE id BETWEEN 100 AND 200`
can then read one contiguous stretch, probably inside a single Range, where a
hashed layout would have to ask all over the cluster. For this to work the key
encoding has to sort the same way the column type does, so that 9 comes before
10 and negative numbers come before both.

Order has a price. If `id` is a counter, every insert lands in the last Range,
however many machines you own, and splitting only moves the end to a new Range.
The common fix is a random key such as a UUID, which spreads the inserts but
gives up useful scans by `id`.

## Three copies of every Range

Our table now fits, but we have made failure more likely. The more machines
there are, the more often one of them dies, and with one copy of each Range its
users would disappear with it. So each Range is replicated, by default to three
nodes, and the copies agree on every write using [Raft](/writing/raft).

There isn't one Raft group for the whole cluster. Each Range runs its own. A
write to user 1042 needs a majority of the three replicas of that one Range, so
two out of three, whatever the rest of the cluster is doing. Losing a node
removes one replica from many different groups, each of which carries on with
its remaining two, and the missing copies are rebuilt elsewhere.

![A sorted key space for the users table cut into three Ranges, with each Range replicated on three of four nodes and one replica of each marked as leaseholder](/assets/images/writing/cockroachdb-ranges.svg)

Reads would be painful if each one had to consult a majority too. So one replica
in each Range is the **leaseholder**, the only one allowed to serve
authoritative reads and to propose writes. Every write goes through it, so it
already knows the latest value and can answer a read from its own copy without a
round trip to the others. It also means the leaseholder's location decides how
fast your reads are.

## Put the copies in the right place

Three copies in one rack would all lose power together, so CockroachDB spreads
replicas across failure domains: different disks, racks, datacenters and regions
where it can. It also balances load, so that busy Ranges don't pile up on one
node. And with a mechanism the paper calls "follow-the-workload", it moves
leaseholders towards wherever the queries are coming from.

Heuristics aren't enough for GDPR, though, because "usually in Europe" is not a
legal answer. We have to state a rule, and for it to apply to European users
their rows need to sit next to each other in the key space. So we make `region`
the first part of the primary key, partition the table on it, and pin each
partition. (The `email` index holds personal data too, so it needs the same
care.) The paper describes several policies, and each one gives something up:

| Policy                      | What is pinned                                      | What you get                        | What you pay                                 |
| --------------------------- | --------------------------------------------------- | ----------------------------------- | -------------------------------------------- |
| Geo-partitioned replicas    | All copies of a partition, in one region            | Fast local reads and writes         | That partition is down if its region is down |
| Geo-partitioned leaseholder | The leaseholder, with other copies in other regions | Fast local reads, survives a region | Writes wait for another region               |
| Duplicated indexes          | A copy of a read-heavy index in every region        | Fast reads everywhere               | Slower writes and more storage               |

Only the first row keeps all copies of European data in Europe, so a strict
residency rule points there. The table also shows a limit no database can
engineer away. To survive the loss of a region, a write must be stored in more
than one region before it is acknowledged, and so it has to wait for the
distance between them.

## Which write came first?

Our rows are safe, but when we left the single server we lost its clock. In one
Postgres instance, one machine decides the order of everything. Now suppose Asha
changes her email through a node in Frankfurt, and right after that a support
agent looks her up through a node in Sydney. CockroachDB keeps multiple versions
of each value, each stamped with a time, and a transaction reads as of its own
timestamp. If Sydney's clock runs 200 ms behind Frankfurt's, the agent's read
can carry an _earlier_ timestamp than the change that already happened.

This is the part I found most interesting. Google's Spanner handles it with
TrueTime, which uses atomic clocks and GPS receivers in every datacenter to keep
the uncertainty tiny, and then waits out that uncertainty when it commits.
CockroachDB's bet is that ordinary servers and clock synchronisation are enough.

The first piece is the **Hybrid-Logical Clock**, which is physical time plus a
logical counter. Every message between nodes carries the sender's clock value,
and the receiver moves its own clock up to at least that. Say Frankfurt is at
10:00:00.500 and sends a message to Sydney, whose hardware says 10:00:00.300.
Sydney's hybrid clock jumps to 10:00:00.500 with its counter one higher, so
whatever it does next is stamped later than what caused it.

That covers nodes that have talked to each other. Frankfurt and Sydney may not
have, so each transaction also carries an **uncertainty interval**, running from
its own timestamp to that timestamp plus the maximum clock offset the cluster
allows (500 ms by default in the paper). When the agent's read finds a version
of Asha's row stamped inside that window, there is no way to know whether it was
written before or after the read began in real time. CockroachDB doesn't guess.
It moves the transaction's timestamp past the uncertain value and evaluates the
read again, so the agent sees the new email.

So Spanner waits on every commit, while CockroachDB pays only when a read
actually lands on an uncertain value.

> **Note:** All of this assumes clocks stay within the configured offset. A node
> that finds itself more than 80% of that offset away from most of its peers
> shuts itself down. If skew does get past the limit, the paper's worst case is
> a stale read. Transactions stay serializable.

## A transaction across several Ranges

We can order events now, so let's create a user:

```sql
BEGIN;
INSERT INTO users VALUES (1042, 'asha@example.com', 'Asha', 'eu');
COMMIT;
```

It looks like one write, but it is two: the row, and the entry in the `email`
index. Those keys are far apart in the sorted list, so they probably belong to
different Ranges on different machines. Nobody should ever see one without the
other.

CockroachDB first writes both as provisional values called **intents**. Each
carries a pointer to a **transaction record**, a single key which says whether
the transaction is `pending`, `staging`, `committed` or `aborted`. Anyone who
runs into an intent follows the pointer to learn whether to believe it. Changing
two places at once becomes changing a single record, and the intents can be
tidied into normal values afterwards.

### When two transactions collide

The paper describes the protocol as optimistic: transactions go ahead, and many
conflicts are settled by moving timestamps forward. For example, if someone has
already read a key at time 20 and our transaction tries to write it at time 15,
that write would change what the reader should have seen. So our timestamp is
pushed past 20.

But everything our transaction read was read at the old time. The database
therefore does a **read refresh**, checking whether any key it read has changed
between the old and the new timestamp. If none has, the earlier reads are just
as true at the new time and the transaction continues. If one has, it must
restart.

"Optimistic" doesn't mean nobody ever waits. A read that meets an intent from a
live transaction with an earlier timestamp normally waits for that transaction
to finish, and two writers of the same key queue up, with deadlock detection to
break cycles. Applications still need retry logic for transactions that can't be
refreshed.

### Paying for one round trip instead of several

Every replicated write costs a round of consensus, and between regions that
round trip dominates everything else. Done simply, our insert needs one round
for the row, another for the index entry, and a third to mark the record
`committed`. Two optimisations remove most of that.

**Write pipelining** sends the index write without waiting for the row's write
to finish replicating, which is safe because the two don't overlap. That leaves
two rounds, the writes and then the commit marker. The marker seems to need its
own, since we can't say "committed" before the writes have survived.

**Parallel commits** gets around this by changing what the marker says. The
record is written as `staging` along with a list of the writes still in flight,
and it means "this transaction is committed if all of these writes made it". It
can be sent at the same time as the writes, and once everything has replicated,
the client gets its answer.

![Timeline comparing two sequential consensus rounds, writes and then the commit marker, with parallel commits, where the writes and a staging record replicate in the same round](/assets/images/writing/cockroachdb-parallel-commits.svg)

The record is changed to `committed` in the background. If the node running the
transaction dies before that, the next transaction to find the `staging` record
has the list, so it can check each write and work out the outcome itself.

Each extra secondary index on `users` is another key to write, and probably
another Range. In the paper's benchmark, throughput stays roughly flat and
latency close to constant as indexes are added, while classic two-phase commit
degrades noticeably. The best case reported is up to 72% more throughput and up
to 47% lower median latency.

## What the application sees

The application still sees one `users` table. CockroachDB speaks the Postgres
wire protocol, so existing drivers and ORMs connect to it as they would to
Postgres, and no query has to mention a Range. The SQL layer treats everything
below it as one sorted key-value store. The planner is the exception. It is
cost-based, like the one in Postgres, but its costs include _locality_. If a
small reference table has a copy of its index in three regions, it picks the
copy that avoids crossing an ocean, much as a single-node planner picks between
two indexes using estimated row counts.

## What you give up

Our table can now outgrow a machine, survive a datacenter, keep European rows in
Europe and answer Australians from nearby. None of it is free. A write that
would touch one disk in Postgres now waits for a majority of replicas.
Sequential keys go from sensible default to bottleneck. Transactions can be
asked to retry because of a clock. If your data fits on one server and your
users are near it, plain Postgres is simpler and will likely be faster.

A lot rests on one early decision. The database is a single sorted list of keys,
and each hard problem is solved for a small piece of that list. Consensus,
leases and placement all work per Range, and transactions join the pieces back
into one database.

## Sources

These are what I worked from for CS60113:

- [The SIGMOD'20 paper](https://www.cockroachlabs.com/guides/sigmod-2020-cockroachdb-resilient-geo-distributed-sql-database/)
  by Taft, Sharif, Matei, VanBenschoten and others, the foundation for all of
  this.
- [Peter Mattis's QCon slides](/assets/pdf/cockroachdb/qcon_architecture_of_a_geo-distributed_sql_database.pdf),
  which walk through Ranges, replication and transactions slide by slide.
- [My concept explainer](/assets/pdf/cockroachdb/CockroachDB_Concept_Explainer.pdf),
  written while working through the paper, with more depth on the clock and
  parallel commits than fits here.
- [My CS60113 presentation slides](/assets/pdf/cockroachdb/CockroachDB_Presentation.pdf)
  and the
  [speaker script](/assets/pdf/cockroachdb/CockroachDB_Speaker_Script.txt) that
  goes with them.

The [Raft post](/writing/raft) covers the consensus layer that everything here
stands on.
