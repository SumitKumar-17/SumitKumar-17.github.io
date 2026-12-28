---
title: "Stale Grounding: The Cache-Invalidation Problem in RAG"
date: 2026-09-26
topic: AI
lead: >-
  Your vector index is a cache, and nobody invalidated it. How a support bot
  kept quoting an old refund policy, and what it took to make the index notice
  change.
---

![Rows of server racks lit in blue, representing a data center hosting a vector index](https://images.unsplash.com/photo-1695668548342-c0c1ad479aee?w=1600&q=80&auto=format&fit=crop)
_Photo by [Kevin Ache](https://unsplash.com/@kevinache) on
[Unsplash](https://unsplash.com/photos/a-rack-of-servers-in-a-server-room-2JJ3wBHu4_0)_

A support agent pinged me on a Tuesday afternoon with a screenshot of our
internal docs bot telling a customer they had 30 days to request a refund.
Finance had changed the policy to 14 days three weeks earlier. The change was
live everywhere else that mattered: the public help center, the terms page, the
billing team's own dashboard. The one place it hadn't reached was the index our
support bot read from.

What struck me about the screenshot was how confident it was:

> **Customer:** how many days do I have to request a refund after purchase?
>
> **Bot:** You have **30 days** from your purchase date to request a full
> refund. Just reach out to support with your order number and we'll take care
> of it right away!

The answer was cheerful, correctly formatted, grounded in a real chunk of what
used to be our refund policy, and wrong. It wasn't a hallucination, because the
model hadn't made anything up. It had faithfully reported a fact that stopped
being true twenty-one days earlier.

Nobody had touched the retrieval pipeline or the embeddings, and that turned out
to be the problem. The pipeline was working as designed, and nothing in the
design gave it a way to know that a document had changed.

_(I've swapped the company, the product, and the exact numbers in this post. The
mechanism and the mistake are both real, and I've watched some version of this
happen at more than one place, which is why I think it's worth writing down.)_

This post follows that one refund policy through the system. We'll look at why
the old pipeline missed the change, then rebuild it so that an edit reaches the
index quickly, retrieval knows how far behind it might be, and a test fails when
either stops being true. Along the way the same problem turns up in two places
that are easy to overlook: the embedding model, and a second cache sitting above
the first.

## The index is a cache

Every RAG writeup I'd read up to that point was about chunking strategy,
embedding model choice, rerankers, or hybrid search. All of that is useful, and
none of it would have caught this bug. Those techniques improve the _quality_ of
retrieval, meaning whether you find the right chunk. We had found the right
chunk. It was the refund policy, and it was out of date.

What finally made it click for me was to stop thinking of the vector index as a
second copy of the knowledge base. It is a **cache**. More exactly, it is a
read-optimized, precomputed, denormalized derivative of whatever your actual
source of truth is: a CMS, a docs repo, a database of policies, a Confluence
space. And like every cache, it goes stale the moment the source changes and
nobody tells it.

Distributed systems have dealt with this for forty years, and there is a whole
vocabulary for it: TTLs, write-through and write-behind, cache coherence
protocols, the old joke about the two hard problems in computer science. The RAG
tooling I had been reading about had adopted the caching half and said very
little about invalidation. When I put the classic strategies next to our
pipeline, the mapping was direct:

| Classic cache strategy            | What it means for a vector index                                                  | What we were actually doing                                          |
| --------------------------------- | --------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| TTL expiry                        | Chunk expires N hours after `indexed_at`, forced re-embed regardless of change    | Nothing: chunks lived forever once written                           |
| Write-through                     | Source write and index write happen in the same transaction/request               | Nothing: the two were connected by a nightly cron, not a write path  |
| Write-behind / async invalidation | Source write queues an event; index catches up asynchronously, with a bounded lag | This is the one we ended up building                                 |
| Cache coherence / versioning      | Every entry carries a version so a reader can detect it's behind the writer       | Missing: chunks had no version, generation, or timestamp of any kind |

Seen this way, the gap was obvious, because we had none of the four. We didn't
have the cheap one (TTL) or the correct but expensive one (write-through). We
didn't even have a version number that would have let something downstream
notice it was behind.

### Why stale is harder to see in RAG

A stale entry in a normal cache is often visible. You get a 404, an old
timestamp, or a page that clearly hasn't refreshed, and somebody reports it.

When a RAG pipeline retrieves a stale chunk, the model has no signal that the
chunk is old. It takes the outdated policy text and writes a warm,
well-formatted answer around it, in the same tone it would use for a chunk
indexed ten minutes ago. Whatever hint of age the original document carried is
gone by the time the customer reads it. The dangerous part is that an outdated
answer and a current one look exactly alike.

Once I saw it that way, the job was no longer to improve retrieval. It was to
build the invalidation half of a cache we already had. To do that, we first need
to look at how the existing pipeline let the refund policy slip through.

## Why the nightly rebuild wasn't enough

Our original pipeline looked like the diagram in almost every RAG tutorial. A
cron job ran every night, pulled the current state of every document from the
CMS, chunked it, embedded everything again, and swapped the collection in the
vector store. It felt safe, because a full rebuild has no partial-update bugs
and leaves nothing to reconcile.

Two things were wrong with it, and they pulled in opposite directions:

- **It was blind.** The job had no idea which documents had changed since the
  previous night, so it embedded three thousand chunks to catch the two that
  mattered.
- **It was still slow.** Even after all that unnecessary work, the freshest a
  fact could ever be was "as of last midnight". A policy published at 9am was
  invisible to the bot until the next night's run. At worst that is just under
  24 hours of silently wrong answers, and only if the run doesn't fail or get
  skipped. Ours did, twice, in the month before the refund incident.

The obvious response to the second problem is to run the job more often, but
that makes the first one worse. You shrink the blind window without closing it,
and you spend more of your embedding budget on text that never changed.

### Measuring the damage

To find out how bad it was, I had to join two systems that had never talked to
each other: the CMS's revision history and the support platform's ticket log.
The timestamps connect them. For each ticket, find the revision of the refund
policy that was in force when the ticket was created, and look for transcripts
that mention the old number.

```sql
select t.ticket_id, t.created_at, t.transcript_excerpt
from support_tickets t
join cms_revisions r
  on r.doc_id = 'refund-policy'
  and t.created_at between r.published_at and r.superseded_at
where t.transcript_excerpt ilike '%30 day%'
  and r.published_at < now() - interval '1 day'  -- skip a revision published in the last day
order by t.created_at;
```

Here `r` is the revision that was live at the time, so a ticket quoting "30 day"
while the 14-day revision was in force is a mismatch. If you adapt this, check
how your CMS stores the _current_ revision. If its `superseded_at` is null, the
`between` never matches and the most important rows disappear, so give it a
far-future value first. A text match also only finds candidates. A customer can
type "30 days" too, so somebody has to read the results.

The query returned 47 tickets over the three-week window. Support had already
resolved most of them by hand by the time we ran it, because a human had caught
the discrepancy and quietly given the customer the right answer. But 11 had gone
out with the 30-day figure standing, unflagged, in the resolution note. Those
eleven customers were told the wrong policy by a system they had no reason to
distrust.

This is the version of our architecture I would draw on a whiteboard now, with
both halves:

![Architecture diagram comparing a blind nightly full-reindex pipeline (before) against an event-driven, content-hashed, freshness-aware pipeline (after)](/assets/images/writing/architecture-before-after.svg)

The bottom row needs two new conversations. The source has to be able to tell
the index what changed, and the index has to be able to tell retrieval how old
its contents are. We'll build them in that order, starting with the smallest
useful piece: knowing whether a chunk changed at all.

## Find the chunks that changed

The core primitive is simple. Store a hash of each chunk's text next to its
vector. When the document comes in again, hash the new chunks and compare. If
the hash is the same, the text is the same, and the vector you already have is
still good.

```python
import hashlib

def content_hash(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()

def diff_chunks(source_chunks: list[dict], indexed_chunks: dict[str, str]) -> dict:
    """
    source_chunks: current chunks pulled from the CMS, each {"chunk_id", "text"}
    indexed_chunks: {chunk_id: content_hash} currently sitting in the vector store
    """
    to_embed, to_tombstone = [], []
    seen = set()

    for chunk in source_chunks:
        h = content_hash(chunk["text"])
        seen.add(chunk["chunk_id"])
        if indexed_chunks.get(chunk["chunk_id"]) != h:
            to_embed.append({**chunk, "content_hash": h})

    to_tombstone = [cid for cid in indexed_chunks if cid not in seen]
    return {"to_embed": to_embed, "to_tombstone": to_tombstone}
```

The function returns two lists because there are two ways to be stale. A chunk
whose text changed needs a new vector. A chunk that no longer exists in the
source needs to go away, and nothing in the new version of the document will
mention it, so you only find it by looking for IDs that are in the index and
missing from the source.

Suppose the refund policy has three chunks, and the edit changes one sentence
and removes another:

```python
before = {
    "refund-policy#0": "Refunds are available on all paid plans.",
    "refund-policy#1": "Customers have 30 days to request a refund.",
    "refund-policy#2": "Refunds over $500 need manager approval.",
}
after = {
    "refund-policy#0": "Refunds are available on all paid plans.",
    "refund-policy#1": "Customers have 14 days to request a refund.",
}
indexed = {cid: content_hash(text) for cid, text in before.items()}
source = [{"chunk_id": cid, "text": text} for cid, text in after.items()]

diff = diff_chunks(source, indexed)
print("embed:    ", [c["chunk_id"] for c in diff["to_embed"]])
print("tombstone:", diff["to_tombstone"])
```

```
embed:     ['refund-policy#1']
tombstone: ['refund-policy#2']
```

The first chunk appears in neither list, and that is where the savings come
from. On a typical day, two or three documents change out of a few hundred. We
went from embedding the whole corpus every night to embedding a handful of
chunks when they actually moved.

> Note: this depends on chunk IDs staying put. If the ID is just a position, as
> it is in this small example, then inserting a paragraph at the top shifts
> every later chunk by one and they all look changed. The result is still
> correct, but you pay to embed the whole document. IDs based on something more
> stable, such as the section heading, keep the diff small.

Now we can tell what changed inside a document. We still need to know when to
look.

## Let the source announce the change

The second half is a webhook in place of a clock. Our CMS already fired an event
on every publish, and we weren't listening to it.

```python
from fastapi import FastAPI

app = FastAPI()

@app.post("/cms-webhook")
async def on_publish(event: dict):
    doc_id, rev, source_updated_at = event["doc_id"], event["rev"], event["updated_at"]
    chunks = fetch_and_chunk(doc_id)
    indexed = get_indexed_hashes(doc_id)

    diff = diff_chunks(chunks, indexed)
    for chunk in diff["to_embed"]:
        vector = embed(chunk["text"])
        upsert_vector(
            chunk_id=chunk["chunk_id"],
            vector=vector,
            metadata={
                "content_hash": chunk["content_hash"],
                "source_updated_at": source_updated_at,
                "indexed_at": now_utc(),
                "generation": rev,
            },
        )
    for chunk_id in diff["to_tombstone"]:
        tombstone_vector(chunk_id)  # soft-delete: filtered at query time, hard-deleted async
```

When finance publishes the 14-day policy, the CMS calls this endpoint with the
document's ID, its revision, and the time of the edit. We fetch that one
document, diff it against what the index holds for it, embed what changed, and
mark what disappeared. In the table from earlier, this is the write-behind row:
the source and the index are still updated separately, but the delay between
them is now the time it takes to process an event.

### Deletes need a tombstone

The last two lines matter more than they appear to. Many vector databases batch
physical deletes for performance, because an approximate nearest neighbour index
doesn't want to reorganize itself on every removal. If a document is withdrawn
and you rely on the physical delete to keep it out of retrieval, you can end up
serving a _deleted_ answer for longer than a merely outdated one.

A **tombstone** closes that gap. It is a flag on the chunk that says "treat this
as gone", checked as a metadata filter at query time. The chunk stops appearing
as soon as the flag is set, and the physical cleanup can happen on its own
schedule without anyone's correctness depending on when it runs.

### Every chunk carries its history

The other easy piece to skip is the metadata. `source_updated_at` says when the
document was edited, `indexed_at` says when we processed that edit, and
`generation` says which revision the chunk came from. Without them, a chunk in
the vector store is just text and numbers, and there is no way to ask how old
the thing you're about to hand the model is. With them, staleness becomes a
number you can query and alert on.

### When the event itself goes wrong

A webhook is a message over a network, so it can be late, repeated, out of
order, or lost. The hash diff already makes repeats harmless, because a second
delivery of the same revision finds nothing to do. The other cases need some
care:

- **Out of order.** If revisions 7 and 8 are processed at the same time, a slow
  worker on 7 can overwrite the result of 8. The `generation` field gives you
  something to check: refuse a write whose generation is lower than the one
  already stored.
- **Lost.** If the event never arrives, nothing else in this design will notice.
  A periodic sweep that runs the same `diff_chunks` over every document catches
  it. It resembles the old nightly job, but it only hashes unchanged text and
  doesn't embed it, so it is cheap.

Cache designs often combine these two mechanisms: events for speed, and a slower
full comparison as a safety net. Even with both, there will be moments when the
index is behind, so the reading side has to be prepared for that.

## Make retrieval check the age

If the metadata is only stored, it will help with the investigation after the
next incident and do nothing to prevent it. Retrieval has to use it.

```python
def retrieve(query: str, top_k: int = 8, max_staleness_hours: float | None = None):
    results = vector_store.search(embed(query), top_k=top_k * 2, filter={"tombstoned": False})

    now = now_utc()
    scored = []
    for r in results:
        lag_hours = (now - r.metadata["source_updated_at"]).total_seconds() / 3600
        if max_staleness_hours is not None and lag_hours > max_staleness_hours:
            continue  # too old for this domain's freshness budget, drop it entirely
        # mild recency penalty rather than a hard cutoff, tunable per collection
        adjusted_score = r.score - min(lag_hours / 500, 0.05)
        scored.append((adjusted_score, r, lag_hours))

    scored.sort(key=lambda x: x[0], reverse=True)
    return scored[:top_k]
```

Three things are happening here. The search asks for twice as many results as it
needs, because some may be thrown away. Anything beyond the budget is dropped
completely. What survives gets a small penalty for age, so that between two
similar matches the newer one tends to win. The penalty grows for the first 25
hours and then stops at 0.05, which keeps an old but clearly better match from
being buried.

### Freshness budgets belong to the document type

The `max_staleness_hours` value shouldn't be one constant for a company's whole
knowledge base. A refund policy with a two-week lag is a liability. The
company's founding story with a two-week lag is fine, because nothing about it
changed and nothing is going to. The **freshness budget** should live next to
the document type. After we'd been burned enough times to take it seriously,
ours looked roughly like this:

| Document type                    | Freshness budget | Reasoning                                                                           |
| -------------------------------- | ---------------- | ----------------------------------------------------------------------------------- |
| Billing / refund / legal policy  | 15 minutes       | Directly quoted to customers; wrong answer is a support or compliance incident      |
| Product feature docs             | 4 hours          | Changes with releases; a few hours of lag is a minor annoyance, not a liability     |
| Pricing pages                    | 1 hour           | Customer-facing dollar amounts; treated closer to policy than to features           |
| Internal runbooks                | 24 hours         | Read by engineers who can sanity-check against the source if something looks off    |
| Company history / marketing copy | 30 days          | Effectively static; a generous budget mostly guards against silent pipeline failure |

The other change worth calling out is what happens when a chunk is dropped for
exceeding its budget and nothing better exists. The system says so, with "I
don't have current information on this", and doesn't quietly answer from what it
has. A customer who gets that reply can ask a person. A customer who gets a
confident wrong number has no reason to.

### Old is not the same as stale

There is a subtlety in that function to settle before you use a budget as tight
as 15 minutes. It measures the time since the source was last edited, and a
refund policy that was edited two years ago and indexed correctly is old without
being stale. With a strict 15-minute cutoff on that number, a perfectly good
policy would be dropped a quarter of an hour after it was published.

![Two timelines: in the first a document was edited long ago and indexed minutes later, so its text is old but correct; in the second an edit from yesterday never reached the index, so the bot serves the wrong text](/assets/images/writing/stale-grounding-rag-cache-invalidation-age-vs-lag.svg)

What the budget should limit is how long the index may have been out of step
with the source. One way to express that is an extra timestamp, say
`verified_at`, that is refreshed whenever the webhook or the sweep confirms the
chunk's hash still matches the source, even if nothing needed embedding.
"Verified within the last 15 minutes" is a promise you can enforce, as long as
the sweep for that document type runs more often than its budget. The age of the
text is still useful for the mild ranking penalty, where being approximately
right is enough.

So far we have assumed that the documents are the only thing that can change.
They aren't.

## When the embedding model changes

There's a second invalidation trigger that is easy to miss entirely, and it is
the embedding model itself.

Swap `text-embedding-3-small` for a newer model, or even bump a version within
the same family, and every vector already in your index was computed by a
function that no longer matches the one embedding your queries. The source
documents haven't changed, so every content hash still matches and the diff
reports nothing to do. The whole cache is stale at once anyway.

Nothing fails loudly, either. If the two models produce vectors of different
lengths, you're lucky, because the database will probably reject the query. If
the lengths match, the cosine similarity between an old-model chunk and a
new-model query is still a number, and it looks like a normal score. It just
means less than it used to, across every result, with no single answer bad
enough to generate a support ticket and get investigated.

We handle this by treating the embedding model's identifier as part of the cache
key:

```python
EMBEDDING_MODEL_VERSION = "text-embedding-3-small@2024-06"

def upsert_vector(chunk_id, vector, metadata):
    metadata["embedding_model_version"] = EMBEDDING_MODEL_VERSION
    vector_store.upsert(chunk_id, vector, metadata)

def retrieve(query, **kwargs):
    query_vector = embed(query, model=EMBEDDING_MODEL_VERSION)
    results = vector_store.search(query_vector, filter={
        "embedding_model_version": EMBEDDING_MODEL_VERSION,
        "tombstoned": False,
    })
    ...
```

With the filter in place, vectors from different models can never be compared.
It also makes the cost of an upgrade plain: change the constant, and until you
re-embed, the search returns nothing at all. So a model upgrade becomes a
deliberate, visible, full-corpus re-embed, much like a schema change in a normal
database. You can write the new vectors alongside the old ones, and switch the
query side over once they are all there. That is more work than editing one line
of config, but the alternative is a silent staleness that nobody scheduled and
that never clears up on its own.

## The cache above the cache

Once I'd fixed the index, I went looking for whoever else had hit this, mostly
to check that I hadn't missed an obvious existing solution. Most of what I found
treats the vector index as the only cache in the system. That was true for us at
the time.

It stopped being true a few months later, when we put a semantic answer cache in
front of the LLM call to cut the cost of repeated questions. It stores each
generated answer, keyed by similarity to past queries, and skips the model
entirely when a near-duplicate question comes in.

That cache has the same staleness problem in a harder form. The vector index is
keyed by `doc_id` and `chunk_id`, so when the refund policy changes I know
exactly which rows to touch. The answer cache is keyed by _query similarity_. It
has no `doc_id` to tombstone by, because a cached answer isn't "about" a
document. It is a piece of generated text that was produced from some set of
chunks at some point in the past, and nothing about the entry points back to
them unless you deliberately record it.

So we record it. For each cached answer, we store which chunk IDs, and which
content hashes of those chunks, went into generating it. When a chunk's hash
changes, we invalidate its index entry and also every cached answer whose
dependency list includes it.

```python
def cache_answer(query: str, answer: str, retrieved_chunks: list[dict]):
    answer_cache.set(
        key=embed(query),
        value=answer,
        depends_on=[(c["chunk_id"], c["content_hash"]) for c in retrieved_chunks],
    )

def invalidate_dependent_answers(chunk_id: str, new_hash: str):
    for entry in answer_cache.find_by_dependency(chunk_id):
        old_hash = dict(entry.depends_on).get(chunk_id)
        if old_hash != new_hash:
            answer_cache.delete(entry.key)
```

![A changed refund policy chunk invalidates its entry in the vector index and then the two cached answers that were built from it, while an answer built from a different document is kept](/assets/images/writing/stale-grounding-rag-cache-invalidation-two-caches.svg)

When the 30-day chunk becomes the 14-day chunk, the answer to "what is the
refund window?" is dropped, and so is every differently worded version of the
question that used the same chunk. An answer about changing a credit card stays,
because it never depended on the policy.

### What the dependency list can't see

Two gaps remain even with this in place. The first is a race: an answer can be
generated from the old chunk, and saved just after the invalidation for that
chunk has run. Comparing the recorded hashes against the index at the moment you
save the answer, or when you read it, narrows that window.

The second is that a dependency list only names chunks that were used. If the
bot once answered "I don't have information on this" and somebody then publishes
a document that covers it, no recorded dependency changes and the old non-answer
survives. An ordinary TTL on cached answers is a reasonable backstop for both,
because it puts a limit on how long any mistake can live.

I don't think this is a widely solved problem yet, at least not in anything I
found written up for a general audience. The closest thing I came across was a
research paper on dependency-consistent answer reuse for RAG serving, which at
least confirms that it's a real, named failure mode and not something specific
to how we'd built things. We ended up with two layers of cache, two different
keys, and two invalidation strategies, and neither covers the other
automatically. If you only invalidate the index, an answer cache in front of it
will keep serving the stale answer with no idea that the chunks underneath have
moved.

## Test that a change arrives

With this many moving parts, you need a test that fails when any of them stops
working. Every RAG eval set I'd used before measured the same thing: given a
fixed corpus, is the retrieved chunk relevant, and is the answer faithful to it?
The bot in the screenshot would have passed both. This bug only shows up when
the corpus _changes_ and the pipeline doesn't keep up, so the test has to change
the source and measure how long the system takes to notice.

```python
def test_freshness_propagation():
    doc_id = create_test_doc("refund policy: 30 days")
    trigger_index_pipeline()
    assert "30 days" in ask("what is the refund window?")

    update_test_doc(doc_id, "refund policy: 14 days")
    trigger_index_pipeline()

    deadline = time.time() + FRESHNESS_SLO_SECONDS
    while time.time() < deadline:
        answer = ask("what is the refund window?")
        if "14 days" in answer and "30 days" not in answer:
            return  # propagated within SLO
        time.sleep(5)

    raise AssertionError(f"stale answer survived past the {FRESHNESS_SLO_SECONDS}s freshness SLO")
```

The first half matters as much as the second. By checking that the bot says "30
days" to begin with, the test proves that the old answer was really in the
system, and possibly in the answer cache, before it asks whether it went away.
The loop then allows the pipeline its agreed time, the freshness SLO, and fails
if the old answer outlives it.

This runs in CI on every deploy to the ingestion pipeline. The CI version
triggers the indexing itself, so it can't tell you whether real publish events
are arriving. For that, a separate synthetic canary runs in production: a real
document, in a real but test-labeled corner of the CMS, is changed on a
schedule, and an alert fires if the answer doesn't flip within the SLO window.
It's the same idea as a synthetic transaction check for an API, aimed at a
failure that few people monitor for.

## What actually changed

We instrumented staleness lag as a real metric, the time between a document's
`updated_at` and the moment its embedding lands in the index. Then we watched it
before and after the rework, which the chart labels CDC, for change data
capture:

![Bar chart comparing staleness lag percentiles before and after the fix: p50 drops from 21.4 hours to 0.18 hours, p95 from 68.5 to 0.9, p99 from 96.2 to 2.4, and the observed maximum from 141 hours to 6.1 hours](/assets/images/writing/staleness-lag-before-after.png)

The p50 moving from about a day down to roughly ten minutes was the expected
win. The number I cared about was the tail. The old pipeline's p99 was four
days, so one change in a hundred took at least that long to reach the bot, and
the worst we saw was 141 hours, nearly six days. The new pipeline's worst case,
across weeks of running it, was a little over six hours. That one came from a
CMS webhook retry storm during an unrelated outage and wasn't its steady-state
behavior.

Median latency is what you put in a demo. Tail latency is what generates support
tickets, and it's the number that should gate a rollout.

Two smaller numbers ended up mattering more day to day than the headline chart.
The ingestion pipeline went from encoding roughly 3,000 chunks a night to an
average of 6, which turned embedding spend from a fixed nightly cost into
something that scales with how much the business actually changes. And in the
two months after rollout, the ticket query from earlier returned zero cases of a
resolved ticket quoting a policy value that had already been superseded, down
from the 11 we found in the three weeks before the fix. I don't trust zero to
hold forever, which is why the freshness canary keeps running and wasn't deleted
when the postmortem closed.

## Where this is still uncomfortable

I don't think this is a solved problem, and I'd rather say what's still rough
than pretend the pipeline above is the final answer.

**A hash only sees text.** It doesn't catch the case where the surrounding
meaning shifts without the specific sentence changing: a policy that is still
technically true but has become misleading because something adjacent to it
changed. I don't have a clean answer for that one. It's closer to a
documentation-quality problem than a pipeline problem.

**The budgets are set by hand.** The freshness budget per document type is a
config value that a human picks. It should probably be informed by how often a
document has historically changed and how costly a wrong answer in that domain
is, but we're not there yet. For now it's a spreadsheet.

**Some data shouldn't be embedded at all.** I think this is the deeper question
underneath the rest. If a fact changes hourly, putting it in a vector index and
then fighting to keep the index in sync is a lot of effort for a poor result.
That data belongs behind a live tool call at generation time. Working out where
that line sits for a given system is, I think, a more interesting design
decision than anything about chunk size, and it gets almost none of the
attention chunk size does.

The lesson I took from the refund policy is a plain one. If you wouldn't ship a
cache without an invalidation strategy, don't ship a vector index without one
either. Know what tells it that the source changed, know how far behind it is
allowed to be, and have a test that changes something and waits to see whether
the answer follows.
