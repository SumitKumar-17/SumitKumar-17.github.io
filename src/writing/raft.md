---
title: Raft, or How a Cluster Agrees on One Truth
date: 2026-09-01
topic: Technology
lead: >-
  "Just have a leader" sounds like the whole answer to keeping five servers in
  agreement. It is the easy 10% of the problem, and Raft is mostly about the
  rest.
---

Start with the dumbest possible way to store some data: one file, on one server.
It works great until that server, or the whole datacenter around it, goes down,
and then the data is gone. The obvious fix is to run several copies on several
machines, and it immediately creates a worse problem. What happens when server A
says the value is 12, server B says 23, and server C says 10?

Getting a set of unreliable machines to agree on anything is the problem Raft
exists to solve. The short answer people give is "elect a leader and let it
decide", which is true and leaves out most of the difficulty. The leader can die
halfway through a write. It can be cut off from the others without knowing it. A
server that slept through the last hour can wake up and want to be in charge.
Let's build up a cluster of five servers, S1 to S5, that stores a few variables
such as `x`, and deal with these as they appear.

## Agree on the log, not the value

Comparing values doesn't get us far. If one server has `x` as 12 and another has
23, nothing in those two numbers says which is newer, or whether one of them
missed an update. So instead of storing only the result, each server keeps a
**log**, an ordered list of the operations that produced it: `x=12`, then `y=4`,
then `x=23`.

Suppose two servers start empty and apply the same operations in the same order.
They must end up in the same state, as long as each operation always has the
same effect. That turns "keep the data consistent" into "keep the log
consistent", which is an easier thing to check, because a log has positions, and
we can ask whether two servers hold the same entry at position 3. Everything
else in Raft is machinery built to protect that one property.

Now we need a rule for who may add to the log. If all five servers accept writes
on their own, two of them will put different operations at position 4 and we are
back where we started.

## One server decides the order

Raft lets a single server, the **leader**, add entries. Clients send their
writes to it, it picks the order, and the other servers, the followers, copy
what it has. The leader also sends regular heartbeats, so the followers know
that it is still there.

When a follower hears nothing for a while, it assumes the leader is gone. It
becomes a candidate, votes for itself, and asks the others for their votes. With
votes from a majority, three out of five here, it is the new leader. Each server
votes at most once per election, and two majorities of the same five servers
always share at least one member, so two candidates can't both win the same
election.

Every election gets a number, called a **term**, that only goes up. Terms are
how servers recognise old news. If S1 was the leader in term 1, lost its network
for a minute, and comes back still believing it is in charge, its messages carry
term 1. The others have moved on to term 2, so they refuse, and S1 sees the
higher number and steps down.

The waiting time before an election is deliberately random for each server. If
every follower noticed the silence at the same instant, they would all become
candidates together, all vote for themselves, and split the vote, possibly again
and again. The paper suggests picking a timeout from a range such as 150 to 300
ms, so that one server usually wakes up first and wins before the others have
started.

### Not everyone deserves to win

A majority of votes isn't enough by itself. Suppose S5 was offline while a
hundred entries were written, and it happens to time out first. If it won, its
stale log would become the official one. So a follower refuses to vote for a
candidate whose log is behind its own. It compares the term of the last entry
first, and the later term wins. If those are equal, the longer log wins.

Length alone would be the wrong test. A server that was leader in an old term
may have piled up many entries that nobody else ever received, which gives it a
long log full of things that never counted.

## Appended is not committed

We have a leader, so let's write something. A client sends `x=10` to S1. S1
appends it to its own log as entry #4 and ships it to the followers, who append
it too. When is it safe to tell the client "done"?

If S1 answers right after its own append, one crash loses the write. If it waits
for all five servers, one slow machine stops the whole cluster. Raft picks the
point in between: an entry is **committed** once a _majority_ of servers have
it. The leader then applies the entry, answers the client, and lets the
followers know they can apply it as well, which they learn from the next message
it sends them.

![Five servers with entries 1 to 4. On the left, entry 4 has reached only the leader and one follower, so it is appended but not committed. On the right it has reached three of five servers, so it is committed.](/assets/images/writing/raft-commit.svg)

The left side of the picture is the case this protects against. The leader
reached exactly one follower before the rest of the cluster dropped off. Two
servers out of five have the entry, so it is provisional, and the client was
never told it succeeded. S3, S4 and S5 can elect a new leader among themselves
and carry on without it.

On the right, three servers have it. Any future leader needs three votes, and
any three servers include at least one that has entry #4. That server won't vote
for a candidate whose log is behind its own, so the entry can't be lost by an
election. The voting rule and the majority rule only work because of each other.

> Note: "not committed" doesn't mean "will be discarded". If S2 wins the next
> election, it still has the entry and may go on to commit it. A client that
> gets a timeout can't tell whether its write happened, so retries have to be
> safe to repeat.

## Catching up a server that was away

Now S5 comes back after being offline. Its log ends at entry #3 and the leader
wants to hand it entry #6. Appending that directly would leave a gap. There is a
nastier version as well: S5 might have an entry #4 of its own, left over from a
leader that crashed before the entry spread, and it doesn't match the entry #4
everyone else has.

Raft handles both with one check. Along with each new entry, the leader sends
the position and term of the entry just before it. If the follower doesn't have
that exact entry, it rejects the append, and the leader tries again one entry
earlier. Here are both sides of that conversation in Python, leaving out the
networking and the leader's own term:

```python
# A log is a list of (term, command). Positions are numbered from 1.
def append_entries(log, prev_index, prev_term, entries):
    """Runs on the follower. Returns True if the entries were accepted."""
    if prev_index > len(log):
        return False  # we have a gap
    if prev_index > 0 and log[prev_index - 1][0] != prev_term:
        return False  # same position, different history
    for i, entry in enumerate(entries, start=prev_index):
        if i < len(log) and log[i][0] != entry[0]:
            del log[i:]  # conflict: drop it and everything after it
        if i >= len(log):
            log.append(entry)
    return True


def replicate(leader, follower):
    """Runs on the leader. Walks back until the two logs agree."""
    prev = len(leader) - 1
    while True:
        prev_term = leader[prev - 1][0] if prev > 0 else 0
        ok = append_entries(follower, prev, prev_term, leader[prev:])
        verdict = "accepted" if ok else "rejected"
        print(f"send from #{prev + 1}, previous is #{prev} (term {prev_term}): {verdict}")
        if ok:
            return
        prev -= 1
```

Give the leader six entries and a follower that has the first three plus a
leftover `x=99` from term 1 at position 4, and this is what happens:

```text
send from #6, previous is #5 (term 2): rejected
send from #5, previous is #4 (term 2): rejected
send from #4, previous is #3 (term 1): accepted
logs equal: True
```

The first attempt fails because the follower has no entry #5. The second fails
for a different reason: it does have an entry #4, but from term 1, and the
leader's is from term 2. At #3 they agree, so the follower drops `x=99` and
takes everything from #4 onwards.

![The leader has six entries. The follower matches up to entry 3 and has a conflicting entry 4 from an older term. After the repair, the conflicting entry is dropped and entries 4 to 6 are copied from the leader.](/assets/images/writing/raft-log-repair.svg)

It may look risky to stop at the first match without checking entries #1 and #2.
It is safe because every append went through this same check. Entry #3 was only
accepted after #2 matched, and #2 only after #1. So if two logs hold the same
position with the same term, everything before it is the same too. And dropping
`x=99` loses nothing that was promised, because a committed entry would be in
the leader's log.

## The details that are easy to get wrong

Those are the main parts, and a cluster built from them would mostly work. A few
rules in the paper look like small print until you ask what happens without
them.

**A server must remember its vote through a restart.** The current term, the
vote and the log all have to be on disk before the server replies to anyone. If
S3 votes for S1, crashes, restarts with no memory of it and votes for S2 in the
same term, both can reach three votes. Now there are two leaders in one term,
and the argument about majorities falls apart.

**A new leader can't commit old entries by counting copies.** Say it finds an
entry from an earlier term and spreads it to a majority. A server with a later
last term could still win an election and overwrite that entry, because the
voting rule compares terms first. So a leader counts copies only for entries
from its own term. Once one of those is committed, everything before it is
committed along with it. This is Figure 8 in the paper, and it deserves a slow
read.

**Reads need care too.** A leader that has been cut off doesn't know it yet, and
would happily answer a read with an old value. Before it answers, it has to
check with a majority that it is still the leader.

**The log can't grow forever.** Servers save a snapshot of their state from time
to time and drop the entries it covers. If a follower is so far behind that the
entries it needs are gone, the leader sends the snapshot instead.

## It isn't only for databases

The part I found most elegant is that this goes well beyond a database log. Raft
doesn't care what the entries _mean_. Replace "apply this write" with a step of
any deterministic state machine, and every server ends up in the same state when
given the same sequence of inputs. The entries could be configuration changes,
or locks being taken and released.

That is the actual abstraction, and it is why the same algorithm sits under
key-value stores, configuration services and distributed SQL databases.
CockroachDB and YugabyteDB split their data into many pieces and run an
independent Raft group for each one, side by side, so that no single leader has
to handle every write.

## What it costs

Agreement isn't free. Every write waits for a round trip to a majority, so the
distance between your servers becomes part of your write latency. A cluster of
five keeps working with two servers down, and with three down it stops accepting
writes. That is the intended behaviour, because the remaining two can't know
whether the other three are dead or are carrying on without them. Adding servers
lets you survive more failures, but it doesn't make writes faster, since each
one now needs more copies.

What you get in return is a precise promise. Once the cluster says an entry is
committed, that entry stays at its position in the log, whichever server leads
next. The elections, the terms and the walking backward are all there to keep
that promise.

Sources: Diego Ongaro and John Ousterhout's original paper,
["In Search of an Understandable Consensus Algorithm"](/assets/pdf/raft/raft.pdf)
(also mirrored at [raft.github.io](https://raft.github.io/raft.pdf)), and the
interactive visualization at
[thesecretlivesofdata.com/raft](https://thesecretlivesofdata.com/raft/), which
is worth clicking through even after reading the paper.
