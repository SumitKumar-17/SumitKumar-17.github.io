---
title: "Stale Grounding: The Cache-Invalidation Problem in RAG"
date: 2026-09-26
topic: AI
lead: >-
  Your vector index is a cache, and nobody is invalidating it. A support bot, a
  wrong refund policy, and how to fix it.
---

![Rows of server racks lit in blue, representing a data center hosting a vector index](https://images.unsplash.com/photo-1695668548342-c0c1ad479aee?w=1600&q=80&auto=format&fit=crop)
_Photo by [Kevin Ache](https://unsplash.com/@kevinache) on
[Unsplash](https://unsplash.com/photos/a-rack-of-servers-in-a-server-room-2JJ3wBHu4_0)_

On a Tuesday afternoon a support agent sent me a screenshot of our docs bot.

> **Customer:** how many days do I have to request a refund after purchase?
>
> **Bot:** You have **30 days** from your purchase date to request a full
> refund. Just reach out to support with your order number and we'll take care
> of it right away!

Friendly, neat, and wrong. Finance had changed the window to 14 days three weeks
earlier. The help center, the terms page and the billing dashboard all said 14.
Only the bot still said 30.

The model hadn't made anything up. It had found our old refund policy and
repeated it faithfully.

_(I've swapped the company, the product and the exact numbers. The mechanism and
the mistake are real, and I've seen a version of it in more than one place.)_

## How the pipeline worked

Like most retrieval (RAG) setups, we cut documents into chunks, turned each
chunk into a vector with an embedding model, and stored the vectors. A question
gets the closest chunks, and the model answers from them.

To keep it fresh, a job ran every night. It pulled every document, chunked it,
embedded everything again and swapped in the new collection.

A full rebuild felt safe. It had two problems.

- **It was blind.** It didn't know what had changed, so it embedded three
  thousand chunks to catch the two that mattered.
- **It was slow.** A policy published at 9am stayed invisible until the next
  night, and longer if the run failed. Ours had failed twice in the month before
  the refund incident.

## How bad was it?

To find out, I joined the CMS revision history to the support ticket log.

```sql
select t.ticket_id, t.created_at, t.transcript_excerpt
from support_tickets t
join cms_revisions r
  on r.doc_id = 'refund-policy'
  and t.created_at between r.published_at and r.superseded_at
where t.transcript_excerpt ilike '%30 day%'
  and r.published_at < now() - interval '1 day'  -- revision already superseded when the ticket was created
order by t.created_at;
```

It returned 47 tickets over three weeks. A person had caught most of them and
given the right answer. Eleven had gone out with "30 days" in the resolution
note.

## A vector index is a cache

Here is what finally made it click. A vector index isn't a second copy of your
knowledge base. It is a **cache**: precomputed from a source, and stale as soon
as the source changes.

Caches are an old problem with known answers. Set them next to what we did:

| Classic cache strategy            | What it means for a vector index                                                  | What we were actually doing                                          |
| --------------------------------- | --------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| TTL expiry                        | Chunk expires N hours after `indexed_at`, forced re-embed regardless of change    | Nothing: chunks lived forever once written                           |
| Write-through                     | Source write and index write happen in the same transaction/request               | Nothing: the two were connected by a nightly cron, not a write path  |
| Write-behind / async invalidation | Source write queues an event; index catches up asynchronously, with a bounded lag | This is the one we ended up building                                 |
| Cache coherence / versioning      | Every entry carries a version so a reader can detect it's behind the writer       | Missing: chunks had no version, generation, or timestamp of any kind |

We had none of the four.

It is also worse than an ordinary stale cache. A stale web page often looks
stale. A language model doesn't know a chunk is old, so it writes it up with the
same confidence as one indexed ten minutes ago.

So the job wasn't better retrieval. It was building the invalidation that was
missing.

![Architecture diagram comparing a blind nightly full-reindex pipeline (before) against an event-driven, content-hashed, freshness-aware pipeline (after)](/assets/images/writing/architecture-before-after.svg)

Running the nightly job more often would only shrink the gap, and pay to embed
unchanged text each time. The source has to say what changed, and the index has
to know how old its contents are.

## Fix 1: only embed what changed

Store a hash of each chunk's text. A new hash means the text changed.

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

On a typical day two or three documents change out of a few hundred. We went
from embedding about 3,000 chunks a night to about 6.

## Fix 2: listen for changes

The CMS already sent an event on every publish. We weren't listening.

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

Look at the tombstone step. Many vector databases delete in batches, so a
removed document can linger. A "tombstoned" flag, filtered at query time, hides
it at once. The real delete can happen later.

Each chunk also carries `source_updated_at`, `indexed_at` and `generation`.
Without them you can't ask how old a chunk is. With them, staleness is a number
you can alert on.

## Fix 3: check the age when you retrieve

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

How old is too old depends on the document. A two week lag on the refund policy
is a problem. On the company's founding story it doesn't matter.

| Document type                    | Freshness budget | Reasoning                                                                           |
| -------------------------------- | ---------------- | ----------------------------------------------------------------------------------- |
| Billing / refund / legal policy  | 15 minutes       | Directly quoted to customers; wrong answer is a support or compliance incident      |
| Product feature docs             | 4 hours          | Changes with releases; a few hours of lag is a minor annoyance, not a liability     |
| Pricing pages                    | 1 hour           | Customer-facing dollar amounts; treated closer to policy than to features           |
| Internal runbooks                | 24 hours         | Read by engineers who can sanity-check against the source if something looks off    |
| Company history / marketing copy | 30 days          | Effectively static; a generous budget mostly guards against silent pipeline failure |

If every match is too old, the bot says "I don't have current information on
this". That is far better than a confident old answer.

## The change you don't see coming

Documents aren't the only thing that changes. So does the embedding model.

Upgrade it, and every stored vector was made by a different function from the
one now embedding your questions. Nothing errors. You still get similarity
scores. They just mean less, across every answer.

So we made the model version part of the cache key.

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

Now an upgrade is a planned, full re-embed, like a schema migration.

## The cache above the cache

A few months later we added an answer cache in front of the model: if a new
question is close enough to an old one, return the saved answer.

It goes stale too, and it is harder to fix. The index is keyed by document, so I
know which rows a policy change touches. The answer cache is keyed by how
similar questions are. Nothing says which documents an answer came from.

So we record it. Each cached answer lists the chunks, and their hashes, that
produced it. When a chunk changes, every answer depending on it is dropped.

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

I don't think this is widely solved. The closest thing I found was research on
reusing answers consistently with their dependencies.

## Test that changes arrive

Our tests asked whether retrieval was relevant and answers were faithful, on a
fixed set of documents. This bug only appears when the documents change.

So the test changes one and times how long the system takes to notice.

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

It runs in CI when the ingestion pipeline is deployed. A second copy runs in
production against a real, clearly labelled test document, and alerts if the
answer doesn't change in time.

## What changed

We measured the lag between a document's `updated_at` and its new vector landing
in the index.

![Bar chart comparing staleness lag percentiles before and after the fix: p50 drops from 21.4 hours to 0.18 hours, p95 from 68.5 to 0.9, p99 from 96.2 to 2.4, and the observed maximum from 141 hours to 6.1 hours](/assets/images/writing/staleness-lag-before-after.png)

The middle case (p50) went from about a day to about ten minutes. The tail
matters more. The old p99 was four days. The worst case seen with the new
pipeline was just over six hours, during a webhook retry storm in an unrelated
outage.

Embedding costs now follow how much actually changes. And in the two months
after rollout, the ticket query found no cases, down from 11 in the three weeks
before. I don't trust zero to last, which is why the freshness test keeps
running.

## Still not solved

- A hash catches changed text. It misses a sentence that is still true but has
  become misleading because something near it changed.
- A person sets each freshness budget by hand. It should probably come from how
  often a document changes and how costly a wrong answer is.
- Some facts shouldn't be embedded at all. If something changes every hour,
  fetch it with a live tool call when you answer.

If you wouldn't ship a cache without a way to invalidate it, don't ship a vector
index without one.
