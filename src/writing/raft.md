---
title: Raft, or How a Cluster Agrees on One Truth
date: 2026-09-01
topic: Technology
lead: >-
  Getting several machines to agree on one value is harder than it sounds. This
  is how Raft does it.
---

Put your data in one file on one server. It works well until that server dies,
and then your data is gone.

So you keep copies on three servers. Now you have a new problem. Server A says
the value is 12. Server B says 23. Server C says 10. Which one is right?

The servers need to agree, even while some of them are slow, crashed or cut off
from the others. Raft is an algorithm for exactly that.

## Agree on the steps, not the result

Raft doesn't compare the data itself. Each server keeps a **log**: an ordered
list of operations such as "set x to 12".

If two servers start empty and apply the same operations in the same order, they
end up with the same data. So the question "is the data the same?" becomes "is
the log the same?". Everything else in Raft protects the log.

## Pick one server to be in charge

Only one server, the **leader**, may add to the log. It sends regular heartbeats
to the others, which are called followers.

If a follower stops hearing heartbeats, it assumes the leader is gone. It
becomes a candidate and asks the others for votes.

Each follower waits a slightly different, random time before doing this. If they
all noticed at once, they would all run for leader, split the vote, and repeat.

A follower also refuses to vote for a candidate whose log is older than its own.
"Older" means the last entry comes from an earlier term, or from the same term
with a shorter log. This stops a server with stale data from taking over.

## Appended is not committed

The leader adds an entry to its own log and sends it to the followers. They add
it too. The entry still isn't final.

It becomes **committed** only when a majority of servers have it. Then the
leader tells everyone to apply it.

Why wait? Imagine the leader reaches one follower and then both are cut off.
That entry exists on two servers out of five. It was never promised to anyone,
so the rest of the cluster can safely move on without it.

## Catching up after being away

A follower comes back after a while. Its log ends at entry 3. The leader is
about to send entry 6.

Appending it would leave a hole. So with every new entry, the leader also says
which entry came before it. The follower doesn't have that one, and says no.

The leader steps back one entry and tries again. It keeps going until they reach
an entry they both have, then sends everything after it.

## It isn't only for databases

Raft doesn't care what the entries mean. Feed the same inputs, in the same
order, to any state machine and every copy ends in the same state.

That is why the same algorithm sits under key-value stores, configuration
services and distributed SQL databases. CockroachDB and YugabyteDB run many
small Raft groups side by side.

Sources: Diego Ongaro and John Ousterhout's paper,
["In Search of an Understandable Consensus Algorithm"](/assets/pdf/raft/raft.pdf)
(also at [raft.github.io](https://raft.github.io/raft.pdf)), and the interactive
visualization at
[thesecretlivesofdata.com/raft](https://thesecretlivesofdata.com/raft/). Click
through it even after reading the paper.
