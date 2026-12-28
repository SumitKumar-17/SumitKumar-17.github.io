---
title: What I Learned Trying to Serve 1 Million Requests/Second
date: 2026-08-22
topic: Technology
lead: >-
  I ran the node-1m-rps and cpp-1m-rps projects myself and landed in the same
  ballpark as the video behind them. Here is what breaks on the way to a
  million, in the order I hit it, and why.
---

I spent a weekend running [agile8118](https://github.com/agile8118)'s
[node-1m-rps](https://github.com/agile8118/node-1m-rps) and
[cpp-1m-rps](https://github.com/agile8118/cpp-1m-rps), after watching the video
that walks through them,
[Let's Handle 1 Million Requests per Second](https://www.youtube.com/watch?v=W4EwfEU8CGA).
I didn't want to take the numbers on faith, so I cloned both repos, ran the same
benchmarks locally, and landed in the same ballpark the video reports.

The common answer to "how do you serve a million requests per second?" is to
pick a fast framework and rent a big machine. Both help, and neither gets you
there. A request passes through a chain of parts, and the slowest one sets the
speed of the whole chain. Each time you fix it, a different part becomes the
slowest. I hit four of these walls: the framework, the database, Node itself,
and finally the machine doing the measuring. The fix for each one is a different
kind of idea, so we'll take them in order.

## The framework, and the insert behind it

The Node repo has the same routes written three ways: in Express, in Fastify,
and in Cpeak, a minimal framework with no dependencies. With the same logic
behind each route, any difference comes from the framework, meaning the routing,
the middleware, and the work of turning an object into a response.

You measure it with `autocannon`, which opens a number of connections and sends
requests down them as fast as the server will answer. This is one of the
commands in the repo:

```sh
autocannon -m GET --connections 20 --duration 20 --pipelining 2 --workers 6 \
  http://localhost:3000/simple
```

Express loses badly. Mine landed at around 14,000 to 20,000 requests per second.
Fastify and Cpeak were both far ahead of it and close to each other. On a route
that only returns a tiny JSON object the framework is most of the work, so its
overhead is most of what you see.

So we pick a fast one and move on to a route that does something useful.
`POST /code` inserts one row into Postgres and returns it, and there the
throughput collapses, whichever framework is in front.

The reason is in what one insert has to do. The request travels to Postgres,
which parses it, writes the row and its index entries, and then makes the commit
durable by flushing its log to disk before it answers. (I wrote about that log
in [the WAL post](/writing/wal).) Postgres can share one flush between several
commits that arrive together, but every request is still a separate transaction
with its own round trip. Saving a few microseconds in the router does nothing
for a request which spends nearly all its time waiting for the database.

The obvious move is to buy a faster disk. I raised the disk IOPS on a test
database and gained maybe 2x, for a few hundred dollars more a month. That is a
real improvement, and it is nowhere near enough to close the gap.

## Stop writing to Postgres on every request

If one database won't reach a million writes per second, the way forward is to
stop asking it to. The request doesn't need the row to be in Postgres before it
gets its answer. It needs the row to be somewhere fast, with a promise that it
will reach Postgres later. So the fast routes write to Redis and leave Postgres
for a separate step.

The repo's `POST /code-ultra-fast` makes two Redis calls. It stores the record
under its own key, and it pushes the record's ID onto a queue of things still to
be copied:

```js
await redis.set(`code:{${id}}`, record);
await redis.lpush(`codes:sync_queue:{${shard}}`, id);
```

Redis answers from memory, so there is no disk flush in the way. But this only
moves the ceiling. A single Redis instance tops out at around 100,000 operations
per second, because it executes commands one at a time on one thread. That
design is why each command is simple and safe, and it also means a server with
more cores won't make that instance much faster. It is a number worth
remembering, since it is ten times short of our goal.

### Sharding: many small Redises

If one thread is the limit, we need more threads that don't have to coordinate,
and that means splitting the keys between separate instances. The repo runs a
Redis Cluster of 30 nodes, 15 primaries and 15 replicas. Fifteen primaries at
about 100,000 operations each gives a rough ceiling of 1.5 million, and this is
the setup that clears a million writes per second.

A cluster needs a rule for which node owns which key. Redis hashes every key
into one of 16,384 **hash slots**, and each primary owns a share of the slots.
The client keeps a copy of that map, so it can compute the slot and talk to the
right primary directly, with no proxy in the middle to become the next
bottleneck. You can ask Redis for the slot of any key:

```console
$ redis-cli cluster keyslot 'code:{a1}'
(integer) 7785
$ redis-cli cluster keyslot 'code:{b2}'
(integer) 15193
$ redis-cli cluster keyslot 'codes:sync_queue'
(integer) 12916
```

The first two show why it works: different records land in different slots, so
the load spreads by itself. The third shows how it can go wrong. A queue is a
single key, so it has a single slot on a single primary. If every request pushed
to one `codes:sync_queue`, fourteen primaries would share the records while one
took every push, and we would be back at the ceiling of one Redis.

That is what `shard` is for in the code above. The route picks a random number
from 1 to 100 and pushes to that queue, so the queue is split up as well:

```console
$ redis-cli cluster keyslot 'codes:sync_queue:{1}'
(integer) 9842
$ redis-cli cluster keyslot 'codes:sync_queue:{2}'
(integer) 5649
$ redis-cli cluster keyslot 'codes:sync_queue:{3}'
(integer) 1584
```

The curly braces are a **hash tag**, which tells Redis to hash only the part
inside them. Sharding helps only when the traffic actually spreads, and one
popular key is enough to undo it.

![Write path: requests go to Node workers, which write records and queue entries across fifteen Redis primaries, and a separate sync step later copies them to Postgres in batches](/assets/images/writing/1m-rps-write-path.svg)

### Batching: the copy to Postgres

The rows still have to reach Postgres, and the copy would be just as slow if it
inserted them one by one. The difference is that nobody is waiting for it now,
so it can collect many rows and send them together. A batch insert can look like
this:

```sql
INSERT INTO codes (id, code, created_at)
SELECT * FROM unnest($1::uuid[], $2::text[], $3::timestamptz[])
ON CONFLICT (id) DO NOTHING;
```

Each parameter is an array, so a thousand rows travel as one statement in one
transaction. The round trip, the parsing and the log flush are paid once and
shared by all of them. The rows and their index entries still have to be
written, so batching isn't free, but it removes the costs that were repeated for
every request.

The last line is there for crashes. A careful worker removes IDs from the queue
only after Postgres has committed them. If it dies in between, it will send the
same batch again after a restart, and `ON CONFLICT DO NOTHING` makes the second
attempt harmless.

> **Note:** This speed is bought with durability. The repo's cluster script
> turns Redis persistence off, and Redis copies data to its replicas after it
> has already answered the client. A crash at the wrong moment can lose writes
> that users were told had succeeded. That may be fine for a page view and is
> not fine for a payment.

There is also a limit that sharding doesn't remove. If a million rows per second
arrive all day, Postgres must eventually absorb a million rows per second,
batched or not. The queue smooths out a burst. It can't help if the average is
more than the database can take, because then it grows until Redis runs out of
memory. What I took from this wall is to know where your actual ceiling is
before you try to push past it.

## Where Node stops

With storage out of the way, the next wall is the server process. The route that
shows it is a `PATCH` that touches no database at all. It reads a small JSON
body, does some string work, and returns about 30 KB of JSON. On a 192-core
machine, Node plateaus below a million requests per second on it.

One Node process runs JavaScript on one thread, so to use many cores you run
many processes. Node's `cluster` module does this with one **primary** process
that starts the workers and shares a port between them. Here is the smallest
version, where each worker answers with its own number:

```js
const cluster = require("node:cluster");
const http = require("node:http");

if (cluster.isPrimary) {
  for (let i = 0; i < 4; i++) cluster.fork();
} else {
  http
    .createServer((req, res) => res.end(String(cluster.worker.id)))
    .listen(3000);
}
```

It looks as if four workers are listening on port 3000. By default, on every
platform except Windows, only the primary is. It accepts each connection and
hands it to a worker, taking the workers in turn. Sending 1,000 requests, first
with a new connection for each and then all down one connection, makes the
handoff visible:

```text
new connection each time: { '1': 250, '2': 250, '3': 250, '4': 250 }
one connection reused:    { '1': 1000 }
```

With new connections the split is perfectly even, because a single process is
dealing them out. That process has one thread. Workers can be added until the
cores run out, but the dealer can't be, and this is the explanation the project
gives for the plateau: everything funnels through one parent before it fans out.

The second line adds a detail to that. The primary hands out _connections_, and
once a worker has one, all the requests on it go straight to that worker. So the
primary costs most when clients keep reconnecting and much less when connections
stay open. The throughput number alone can't tell you how much of the plateau is
the dispatcher and how much is other work that doesn't spread across cores.

What it can show is how little serial work is needed to do the damage.
**Amdahl's law** says that if a fraction `p` of the work can run in parallel on
`n` cores, the best possible speedup is `1 / ((1 - p) + p / n)`. The C++ repo's
README works this through with assumed values, 95% parallel for Node and 99% for
C++:

| Parallel share | Cores | Best possible speedup |
| -------------- | ----- | --------------------- |
| 95%            | 192   | 18.2x                 |
| 95%            | 700   | 19.5x                 |
| 99%            | 192   | 66x                   |

Those percentages are assumptions, so read the table for its shape. At 95%,
going from 192 cores to 700 buys almost nothing, because the serial 5% is
already the limit. Removing serial work is worth far more than adding cores.

## The rewrite that was four times slower

So the route was rewritten in C++ with Drogon, a framework that runs several
event loops as threads inside one process, with no separate parent dealing out
the work. It should have won easily. The first version was four times _slower_
than Node.

The cause was JSON. Drogon's default JSON library was slower than the one built
into V8, Node's JavaScript engine. We tend to think of `JSON.stringify` as
JavaScript, but it is C++ inside V8 that has been tuned for years. The "slow"
language was calling very fast native code, and the "fast" language was calling
a slower library.

It mattered this much because of the size of the response. For 30 KB of JSON,
the server has to walk an object with a hundred history entries, escape every
string and copy it all into a buffer, for every request. On `/simple`, with a
payload of a few bytes, the same library might have gone unnoticed. Here it was
enough to decide the result.

Swapping in RapidJSON is what got the route past a million. The credit goes to a
parsing library more than to the change of language, and I would not have
guessed that going in. C++ did matter, since it removed the single dispatcher
and allowed that swap, but the rewrite alone made things worse. If you're
planning a rewrite for speed, profile first, because the hot spot may be a
dependency you can replace in an afternoon.

## Proving the number

Now the server can do it, and we still can't show it. A load generator isn't
free to run. For each request it writes to a socket, reads the 30 KB reply,
parses the response and records the time, which is a good part of what the
server does. One tester machine reaches its own limit first, and then the
benchmark reports the speed of the tester.

This failure is easy to miss, because it looks just like a slow server:
throughput goes flat and latency climbs. The way to tell them apart is to look
at both machines. If the client's CPU is full and the server still has idle
cores, you have measured the client.

The video's fix is to stop using one giant tester and use sixty small ones.
Sixty separate 8-core machines all fire `autocannon` at a single 192-core target
in parallel. That is 480 cores of clients to saturate 192 cores of server, which
gives an idea of how expensive it is to ask the question.

![1M RPS by the numbers: 192 cores on the target server, 60 client machines firing load, 2.07 billion requests in 30 minutes, 67.81 TB moved with only ~40 timeouts](/assets/images/writing/1m-rps-rig.svg)

The final clean run in the video lasted 30 minutes, with roughly 2 billion
requests, over 60 terabytes moved, and about 40 timeouts. The figures can be
checked against each other. 2.07 billion requests over 1,800 seconds is about
1.15 million per second, and 67.81 TB divided by 2.07 billion is about 33 KB
each, which matches the size of the route's response. I find the forty timeouts
more convincing than zero would have been.

The length of the run matters too. A 20-second burst can hide slow problems such
as memory growth, or a queue that fills a little faster than it drains. Half an
hour gives them time to show up.

## What stuck

None of this had to be groundbreaking to be worth doing. Running it myself
changed what I remember from it:

- The framework benchmark is the least interesting part. It matters only while
  the framework is the slowest thing in the request.
- The database is where most people would give up, and the way past it was to
  change when the write happens.
- The C++ rewrite matters far less than the one change of JSON library.

A million requests per second is also a very particular target. The route that
reached it touches no database, and the one that stores data gets its speed by
giving up some durability. Most applications will never need either. The method
carries over to any scale, though: find the slowest part, understand _why_ it is
slow, fix that, and measure again, because the slowest part will have moved.

Go read the repos and, if you can, run them. The numbers hit differently when
they're on your own screen.
