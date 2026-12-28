---
title: What I Learned Trying to Serve 1 Million Requests/Second
date: 2026-08-22
topic: Technology
lead: >-
  I ran the node-1m-rps and cpp-1m-rps projects myself. Here is what breaks on
  the way to a million requests per second, in order.
---

How hard can a million requests per second be? Pick a fast framework, rent a big
machine, done.

I watched
[Let's Handle 1 Million Requests per Second](https://www.youtube.com/watch?v=W4EwfEU8CGA),
then cloned [agile8118](https://github.com/agile8118)'s
[node-1m-rps](https://github.com/agile8118/node-1m-rps) and
[cpp-1m-rps](https://github.com/agile8118/cpp-1m-rps) and ran the benchmarks
myself. My numbers landed in the same ballpark as the video's.

It takes more than a fast framework. There are four walls.

## Wall 1: the framework

The repo has the same route written three ways: Cpeak (a tiny framework with no
dependencies), Express and Fastify.

Express loses badly. Mine did around 14,000 to 20,000 requests per second.
Fastify and Cpeak are far ahead and close to each other.

So you pick one of those. Then you call the route that writes to Postgres, and
throughput falls off a cliff. No framework fixes that. I raised the disk IOPS on
a test database and got about twice the speed for a few hundred dollars more a
month. Nowhere near enough.

## Wall 2: the database

You won't push a single database to a million writes. The answer is to stop
writing to it on every request.

Write to Redis first, and copy to Postgres later in batches.

One Redis instance tops out around 100,000 operations per second. So the repo
spreads the load over a Redis Cluster of 30 nodes, 15 primaries and 15 replicas.
That is what gets past a million writes per second.

The lesson is to know where your ceiling is before you push against it.

## Wall 3: Node itself

Another route returns about 30 KB of JSON. Even with 192 cores, Node's cluster
mode stalls below a million. All the traffic passes through one parent process
that hands it to the workers, and that parent becomes the limit.

So the route was rewritten in C++ with the Drogon framework.

The first C++ version was four times **slower** than Node. Drogon's default JSON
parser was worse than the one in V8. Switching to RapidJSON is what got it past
a million. The fix was a parsing library, not the language.

## Wall 4: proving it

Now the server can do it, but one test machine can't send that much traffic. It
becomes the bottleneck itself.

The video's answer is to use sixty small machines instead of one big one. Sixty
8-core clients all fire `autocannon` at one 192-core server.

The final run lasted 30 minutes. About 2 billion requests, over 60 terabytes
moved, and about 40 timeouts.

![1M RPS by the numbers: 192 cores on the target server, 60 client machines firing load, 2.07 billion requests in 30 minutes, 67.81 TB moved with only ~40 timeouts](/assets/images/writing/1m-rps-rig.svg)

## What stuck

The framework benchmark is the least interesting part. The database is where
most people would stop. And the C++ rewrite mattered much less than one change
of JSON parser.

Read the repos. If you can, run them. Numbers on your own screen teach you more
than numbers in a README.
