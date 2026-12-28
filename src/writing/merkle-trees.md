---
title: "Merkle Trees, or How to Diff Two Trees Without Looking at Most of Them"
date: 2026-11-25
topic: Technology
lead: >-
  How do you find the one file that changed among 50,000, without comparing all
  of them? Build the answer step by step and you get a Merkle tree.
---

You have a folder of code on your laptop and a copy of it on a server. You edit
one file. The server needs to find out which one.

## Attempt 1: send everything

Upload the whole folder again. It works, and it is absurd for one changed file.

## Attempt 2: send a fingerprint of each file

A **hash** is a short fingerprint of some data. Change one byte and the hash
changes. So send the server a list of file names and hashes, and let it compare.

Much better. But the list itself grows with the project. Cursor, the AI code
editor, puts a number on it in their post on
[secure codebase indexing](https://cursor.com/blog/secure-codebase-indexing):
"In a workspace with fifty thousand files, just the filenames and SHA-256 hashes
add up to roughly 3.2 MB."

That is 3.2 MB on every sync, even when nothing changed.

## Attempt 3: one fingerprint for everything

Hash all the files together into a single value. If it matches the server's,
nothing changed and you are done. A few bytes.

But if it doesn't match, you have no idea which file is different. You are back
to sending the list.

## Attempt 4: fingerprints of fingerprints

Take both ideas. Hash each file. Then hash those hashes in pairs. Then hash the
results in pairs, and keep going until one hash is left.

That last one is the **root**. This structure is a **Merkle tree**.

![A Merkle tree over 8 files. Editing one file (c.go) only recomputes its own hash and the three ancestors on its path to the root, shown in orange. Verifying that edit against the root only needs the three sibling hashes marked in blue - not the other five files.](/assets/images/writing/merkle-tree.svg)

Now compare roots. If they match, stop. If not, look at the two hashes under the
root and follow only the one that differs. Repeat until you reach a file.

Cursor's post describes exactly this for folders: each folder's hash is built
from the hashes of what is inside it.

## What an edit costs

Edit `c.go`. Its hash changes. So does its parent's, and its grandparent's, up
to the root. Nothing else moves.

With 8 files the tree has 15 hashes, and one edit changes 4 of them: the file
and the three above it. With a million files it is about 21.

So the work grows with the number of **changes**, not the number of **files**.

## What it bought Cursor

Cursor builds a search index of your code, which can take hours for a big
repository. When a teammate has already indexed the same code, you can start
from theirs.

With that, they report the median time to your first query falling from 7.87
seconds to 525 milliseconds. At the 99th percentile it falls from 4.03 hours to
21 seconds.

A different hash, a similarity hash, finds which teammate's index to borrow. The
Merkle tree then shows which of your files match it.

## Proving you have a file

Borrowing an index raises a problem. What stops the server from showing you
search results for code you don't have?

The tree solves that too. In Cursor's words: "You can only compute that hash if
you have the file." Your editor uploads its tree, hashes only, and the server
drops any result your tree can't back up.

Their post doesn't give the exact hashing details, so the code below is my own
version of the idea, not theirs.

## Build one

This Go program builds a tree, returns its root, and makes a **proof** that one
item belongs to it. Checking the proof needs only the item, a few sibling hashes
and the root.

```go
package main

import (
	"bytes"
	"crypto/sha256"
)

type Tree struct {
	levels [][][]byte // levels[0] = leaves, last level = [root]
}

func leafHash(data []byte) []byte {
	h := sha256.Sum256(append([]byte{0x00}, data...))
	return h[:]
}

func nodeHash(left, right []byte) []byte {
	buf := append([]byte{0x01}, left...)
	buf = append(buf, right...)
	h := sha256.Sum256(buf)
	return h[:]
}

func Build(leaves [][]byte) *Tree {
	level := make([][]byte, len(leaves))
	for i, d := range leaves {
		level[i] = leafHash(d)
	}
	levels := [][][]byte{level}
	for len(level) > 1 {
		var next [][]byte
		for i := 0; i < len(level); i += 2 {
			if i+1 == len(level) {
				next = append(next, level[i]) // odd one out: promote, don't duplicate
			} else {
				next = append(next, nodeHash(level[i], level[i+1]))
			}
		}
		levels = append(levels, next)
		level = next
	}
	return &Tree{levels: levels}
}

func (t *Tree) Root() []byte { return t.levels[len(t.levels)-1][0] }

type ProofStep struct {
	Hash    []byte
	IsRight bool // sibling sits to the right of our running hash
}

func (t *Tree) Proof(index int) []ProofStep {
	var proof []ProofStep
	for _, level := range t.levels[:len(t.levels)-1] {
		if index%2 == 0 {
			if index+1 < len(level) {
				proof = append(proof, ProofStep{Hash: level[index+1], IsRight: true})
			}
		} else {
			proof = append(proof, ProofStep{Hash: level[index-1], IsRight: false})
		}
		index /= 2
	}
	return proof
}

func VerifyProof(leaf []byte, proof []ProofStep, root []byte) bool {
	running := leafHash(leaf)
	for _, step := range proof {
		if step.IsRight {
			running = nodeHash(running, step.Hash)
		} else {
			running = nodeHash(step.Hash, running)
		}
	}
	return bytes.Equal(running, root)
}
```

I ran it on a tree of 5 files. Every real file passes, a changed one fails, and
editing one file changes 4 of the 11 hashes.

## Two ways to get it wrong

**Hashing files and pairs the same way.** A pair of child hashes is just bytes.
Someone could hand you those bytes and claim they are a file, and the root would
still match. The code prevents this by putting `0x00` in front of a file and
`0x01` in front of a pair before hashing. Certificate Transparency
([RFC 6962](https://datatracker.ietf.org/doc/html/rfc6962)) does the same.

A related mistake hit Bitcoin. Its tree copies the last item when a level has an
odd count, so two different transaction lists can produce the same root. That is
CVE-2012-2459. The code above moves the odd item up unchanged instead.

**Disagreeing on order.** The tree knows "item 2", not "`c.go`". If your machine
and the server sort files differently, the roots never match, even when every
file is identical. Sorting by path fixes it.

## You have met this before

Git works this way. A commit points to a tree, which holds the hashes of files
and other trees. Two commits with the same folder share one tree hash, so Git
can skip it.

[TimeFS](/projects/timefs), a filesystem I built, does it too. Every file,
folder and commit is stored under its BLAKE3 hash, so a snapshot reuses
everything that didn't change.

The same idea appears in Certificate Transparency logs, BitTorrent, IPFS,
replica repair in Amazon's Dynamo design, and Bitcoin blocks.

## Sources

Cursor's
[secure codebase indexing](https://cursor.com/blog/secure-codebase-indexing)
post, which started this. Ralph Merkle's 1979 patent,
["Method of providing digital signatures"](https://patents.google.com/patent/US4309569A/en),
where the tree comes from. And
[RFC 6962](https://datatracker.ietf.org/doc/html/rfc6962).
