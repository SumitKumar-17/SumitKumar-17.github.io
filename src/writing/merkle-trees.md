---
title: "Merkle Trees, or How to Diff Two Trees Without Looking at Most of Them"
date: 2026-11-25
topic: Technology
lead: >-
  Two copies of a folder, two machines, one edited file. Finding that file
  without sending everything leads, one fix at a time, to the structure under
  Git, Cursor's codebase index and a filesystem I built.
---

I was reading Cursor's post on
[secure codebase indexing](https://cursor.com/blog/secure-codebase-indexing).
They build a searchable index of your code so that the agent can find things in
it, and a repo with tens of thousands of files can take hours to index from
scratch. Usually, though, you indexed this codebase yesterday, or a teammate
already indexed the one you just cloned. Their way of taking advantage of that
rests on a Merkle tree, a structure whose shape I had already used in a project
of my own without ever calling it by name. So I sat down and worked through why
it is the right shape.

The usual definition is "a tree of hashes", which is correct and explains very
little. I think it makes more sense to start with a folder and a shell, and let
the tree show up when we need it. After that we'll use it to prove things, look
at what Cursor does with it, and finish with the places where it gets hard.

## Two folders, one difference

Say you have a small project on your laptop, and a server holds a copy of it.
There are eight files:

```text
api/auth.go   api/routes.go   api/users.go
db/open.go    db/query.go
web/index.html   web/style.css
main.go
```

You edit `api/auth.go` to add two-factor login, and the server has to find out
what changed. On one machine you would run `diff -r laptop server` and be done.
But `diff` reads every byte of both sides, and here there is a network between
them, so running it would cost as much as uploading the whole project again.

What we need is something small that can stand in for a file. A **hash** does
that job. SHA-256 turns any input into 32 bytes, the same input always gives the
same 32 bytes, and nobody knows how to find two different inputs that give the
same result. So we hash every file and write down the results in a manifest:

```sh
$ (cd laptop && find . -type f | LC_ALL=C sort | xargs sha256sum) > laptop.txt
$ (cd server && find . -type f | LC_ALL=C sort | xargs sha256sum) > server.txt
$ diff laptop.txt server.txt
1c1
< 44b34938aaccb69f86caab020d6e66834d069af5be40b2158944b6be5721051c  ./api/auth.go
---
> dec8c3c5e099d43b75b06f72159d0e4aeb893fca707d995625d5abd5dc967b35  ./api/auth.go
```

That is already a working sync tool. The laptop sends its manifest, the server
compares it with its own, and the one line that differs names the one file to
upload. For eight files the manifest is 643 bytes and there is no reason to go
further.

The trouble is that the manifest grows with the project, while the edits don't.
Cursor puts a number on this: with fifty thousand files, the filenames and
SHA-256 hashes alone come to roughly 3.2 MB. You would pay that on every sync,
even when nothing changed.

## One hash for the whole folder

The case where nothing changed is easy to fix, because a manifest is just
another file, and we know how to make a file small:

```sh
$ sha256sum laptop.txt server.txt
341192129b7a1438dfbda31e503a357764c7d05df88f0c07ffd78dfc25883c0f  laptop.txt
857978a4a8a15288b35baaca6f1e9244765450b58d4d80283a2584b4c644850f  server.txt
```

Now each side is described by 32 bytes, however many files it has. This works
because hashes nest: changing one character in one file changes its line in the
manifest, which changes the hash of the manifest. If the two values match, the
folders match and we are done.

Here they don't match, and we are stuck again. The single hash gives no hint
about where the change is, so the server has to ask for the full manifest after
all. We want to begin with the tiny answer and pay for detail only where
something is different.

## Give every folder its own hash

The project is already divided into folders, so we can use that. Instead of one
manifest for everything, each folder gets a small manifest that lists only its
direct contents. A file is listed with the hash of its bytes. A subfolder is
listed with the hash of _its_ manifest. Here is that rule as a short script:

```sh
#!/bin/bash
# print one hash per folder, built from the hashes of what is inside it
export LC_ALL=C
treehash() {
  for entry in "$1"/*; do
    if [ -d "$entry" ]; then
      echo "tree $(treehash "$entry") ${entry##*/}"
    else
      echo "file $(sha256sum < "$entry" | cut -c1-64) ${entry##*/}"
    fi
  done | sha256sum | cut -c1-64
}
for dir in "$@"; do echo "$(treehash "$dir" | cut -c1-12)  $dir"; done
```

The function calls itself for subfolders, so the hashes are built from the
bottom up. (It skips dotfiles, and the last line shortens the output so we can
read it.) Run it on the two roots, then on the folders inside them:

```sh
$ bash treehash.sh laptop server
ec3afed321fc  laptop
056f14448d45  server
$ bash treehash.sh {laptop,server}/{api,db,web}
35ba2f38a6d5  laptop/api
28a746a72aa8  laptop/db
591af2a61422  laptop/web
bae4d4190168  server/api
28a746a72aa8  server/db
591af2a61422  server/web
```

The roots differ, so we look one level down. `db` has the same hash on both
sides, and so does `web`. That settles everything inside those two folders, and
it would settle it just as firmly if `db` held ten thousand files. Only `api`
differs, so we open it, compare its three entries, and arrive at `auth.go`.

![The laptop and server folders drawn as two trees of hashes. The root, api and auth.go have different hashes on each side and are shown in orange. The db, web and main.go hashes are equal, so nothing under them is opened.](/assets/images/writing/merkle-trees-folders.svg)

This structure is called a **Merkle tree**, after Ralph Merkle, who filed a
patent on it in 1979. The hashes at the bottom are the leaves, every hash above
them is computed from its children, and the single hash at the top is the
**root**, which works as a fingerprint of everything below it.

## Git has been doing this all along

You probably have many of these trees on your disk already. If we commit the
server's version of the project to a Git repository, we can ask Git what the top
folder looks like:

```sh
$ git cat-file -p 'HEAD^{tree}'
040000 tree fc64a9ca16d5eda1723ecb3da3bc6896e13bf07f	api
040000 tree ac68a6eb26777bd70e4d7a35f159ee8fd5738120	db
100644 blob 06ab7d0f9a35a7d1070711496d6ca1cb892a258f	main.go
040000 tree 0a54e468f67b1fee0f8d9601f30ece5bc7e5c9fc	web
```

It is the same small manifest our script builds: a type, a hash and a name for
each entry. (Git adds the file mode and uses SHA-1 by default.) A file is a
`blob`, a folder is a `tree`, and a commit records the hash of the top tree. Now
copy in the edited `api/auth.go`, commit, and ask again:

```sh
$ git cat-file -p 'HEAD^{tree}'
040000 tree 65f652ba2757c748f1f47a7eddd93359df530004	api
040000 tree ac68a6eb26777bd70e4d7a35f159ee8fd5738120	db
100644 blob 06ab7d0f9a35a7d1070711496d6ca1cb892a258f	main.go
040000 tree 0a54e468f67b1fee0f8d9601f30ece5bc7e5c9fc	web
```

The file we edited is one level further down, and here it shows up as a new hash
for `api`. The other three lines are identical, so both commits point at the
very same `db` and `web` objects. Git didn't copy them for the second commit,
and it doesn't read them to compare the two. Running
`git diff-tree -r HEAD~1 HEAD` under `strace` shows it opening six objects: two
commits, two top trees, and two versions of `api`. It never opens `db` or `web`.

> Note: this is only part of why `git status` is fast. Tree hashes help Git
> compare the last commit with what you have staged. For your working files it
> mostly compares sizes and timestamps saved in its index.

[TimeFS](/projects/timefs), the versioned filesystem I built, leans on the same
property. Every object (blob, file, tree and commit) is stored under its BLAKE3
hash, and only a few tiny refs pointing into that graph can change. A snapshot
is cheap because an unchanged subtree keeps the hash it had in the previous
commit, so nothing underneath it has to be touched, read or copied.

## What an edit costs

With folders, the cost of an edit depends on how the project is laid out. To
reason about it in general, drop the folders and pair things up: hash each file,
hash those hashes two at a time, and repeat until one is left. This binary
version is the textbook Merkle tree, and here it is with `c.go` edited:

![A Merkle tree over 8 files. Editing one file (c.go) only recomputes its own hash and the three ancestors on its path to the root, shown in orange. Verifying that edit against the root only needs the three sibling hashes marked in blue, not the other five files.](/assets/images/writing/merkle-tree.svg)

The tree has 15 hashes, and the edit changes 4 of them: the leaf and its three
ancestors. Each level has half as many hashes as the one below it, so doubling
the number of files adds only one level. A tree over a million files has 21
levels, so an edit to one file changes 21 hashes out of about two million.

To find a change, we compare roots, go down only where the hashes disagree, and
ignore every subtree that matches. The work grows with the number of _changes_
times the height of the tree, and the number of _files_ matters only through
that height.

## Proving a file belongs, without the other files

So far both sides had a complete copy. Suppose instead that you hold only the
root, 32 bytes from a source you trust. Somebody hands you a `c.go` and claims
it is part of that tree. Can they convince you without sending the other seven
files?

They can, because you are able to rebuild the path yourself. Hash the `c.go` you
were given. With the hash of `d.go` you can compute the parent of the two, with
the hash that covers `a.go` and `b.go` you get the next level up, and with the
one that covers the last four files you reach the top. Then you compare the
result with the root you trust.

![Checking a proof for c.go. The checker hashes the file, then combines it with three sibling hashes sent as the proof, and compares the computed root with the trusted root. The other files are never sent.](/assets/images/writing/merkle-trees-proof.svg)

Those three sibling hashes are a **Merkle proof**. If the file had been altered,
every hash computed from it would be different, and steering a wrong value back
to the right root would mean breaking SHA-256. The proof is also small: for a
million files it is 20 hashes, or 640 bytes.

Here is a small, complete version in Go. It builds a tree over a list of byte
slices, returns the root, produces a proof for one leaf, and verifies that
proof.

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

`VerifyProof` takes no `Tree`. The checker needs only the leaf, the proof and
the root, and folds in one sibling per level. `IsRight` records which side each
sibling sits on, because `nodeHash(a, b)` and `nodeHash(b, a)` are different
values.

I ran this against a 5 file tree before trusting it enough to write about it.
Every real leaf verifies against the root, a tampered leaf doesn't, and editing
one of the five files changes exactly 4 of the 11 hashes in the tree, one per
level. (The 11 counts the unpaired fifth leaf again on each level it is carried
up to.) That last check is the main claim of this post reduced to one assertion.

## What Cursor does with it

Cursor's tree is the folder kind, where each folder's hash is based on the
hashes of its children. The client and the server walk down only the branches
that differ and sync what they find there, so "resend the whole listing, every
time" becomes "resend the parts that moved". Their post doesn't spell out the
hash byte layout, so I won't pretend I know the implementation precisely. The Go
code above is my own version, built to understand the idea.

The larger win comes from reusing a teammate's index when you open a codebase
for the first time. These are the times to first query they report:

| Percentile | Built from scratch | Reusing an index |
| ---------- | ------------------ | ---------------- |
| Median     | 7.87 seconds       | 525 milliseconds |
| p90        | 2.82 minutes       | 1.87 seconds     |
| p99        | 4.03 hours         | 21 seconds       |

The Merkle tree doesn't get all the credit. A separate similarity hash is what
finds a teammate's index worth borrowing. The tree then shows exactly which
files your copy agrees on and which it doesn't, without sending any file
contents to find out.

Borrowing also creates a privacy problem, and their answer to it is the part of
the design I found most clever. Your teammate's copy may contain files you don't
have, and search results from those would leak code you have no business seeing.
So your client uploads its Merkle tree, hashes only, and the server checks every
search result against it. The reasoning is short: "You can only compute that
hash if you have the file." A result that your tree can't back up is dropped.

This is a looser kind of proof than ours, since the client hands over its whole
tree instead of a short path to a trusted root. It also means the hashes need
protecting, because a leaked hash passes the check as well as the file would.
Still, a structure built for detecting changes ends up doing access control.

## Where it gets hard

The idea fits in a few lines of code, and there are several ways for those lines
to be wrong while passing every test you are likely to write.

### A pair of hashes can pretend to be a file

The input to `nodeHash` is two child hashes joined together, and nothing
prevents someone from presenting those 64 bytes as the contents of a file. If
leaves and inner nodes were hashed the same way, that "file" would hash to
exactly the value of the inner node, and its proof would check out even though
it was never in the tree. This is called a second preimage attack.

It is easy to reproduce. Remove the two prefixes from the Go code, join the
first two leaf hashes, and `VerifyProof` accepts the result as a leaf, using the
original proof minus its first step. With the `0x00` and `0x01` bytes in place
it is rejected. Certificate Transparency
([RFC 6962](https://datatracker.ietf.org/doc/html/rfc6962)) uses the same fix,
and it is cheap enough that there is no excuse to skip it.

### Odd levels need a rule

With five leaves, one has no partner. Bitcoin pairs the last hash with a copy of
itself, and that turned into CVE-2012-2459: a list that ends in one `c` and a
list where that `c` really is repeated can produce the same root, so two
different transaction lists look identical from the top. The code above moves
the odd hash up unchanged, so no leaf is counted twice.

### Both sides must agree on order

A Merkle tree has no idea that something is called `c.go`. It knows "leaf number
2". If the client sorts files one way and the server another, their roots never
match even when every file is identical, and you can lose a lot of time to a
"diff" that is only a sorting difference. File paths are a natural, stable sort
key, as long as both sides sort them by the same rules, which is why the shell
commands set `LC_ALL=C`.

### Inserting shifts everything after it

In our binary tree, position decides who gets paired with whom. Add one file
that sorts before the other eight and every pair is a new pair: the 8 leaf
hashes survive and all 7 hashes above them are lost. Add it at the end and all
15 can be reused.

That suits an append-only log such as Certificate Transparency. Data that grows
in the middle needs steadier groups. Folder trees group by folder name, so a new
file in `api` can't disturb `db`, and Amazon's Dynamo design keeps a separate
tree for each range of keys.

### The tree saves comparing, not hashing

Somebody still has to read a file in order to hash it. If you rebuild the tree
from nothing on every sync, you save bandwidth and still read the entire disk.
Real systems remember old hashes and use a cheaper signal, such as a
modification time, to decide which files to hash again.

The shape of the tree is a trade as well. Walking down can cost one network
round trip per level, so a tall tree sends few bytes and waits often. Wider
nodes need fewer trips, but each one is a longer list, and a single folder with
twenty thousand files in it is a manifest again.

## The same tree in other places

The same shape turns up wherever two parties need to agree on a lot of data
without exchanging all of it:

- Certificate Transparency logs prove that a certificate is in a public log
  without making you download the log.
- BitTorrent (in version 2) and IPFS address content by its hash and verify each
  piece as it arrives, so the pieces can come from strangers.
- Dynamo-style databases repair replicas by comparing subtree hashes instead of
  every key.
- Bitcoin puts a Merkle root in each block header, so a light client can check
  one transaction without the rest of the block.

## What to take away

If you have eight files, use the manifest. It is one line of shell, and you can
debug it with `diff`. A Merkle tree starts to pay when the data is large, the
changes are small and the copies are far apart, or when one side has to be
convinced of something without being given everything. It won't tell you which
side is right, and it won't merge two edits.

What makes it work is one fact about hashes: they are cheap to produce and
nearly free to compare, and they stay that way when you nest them. Each level
inherits both properties from the level below, until 32 bytes at the top can
stand in for everything beneath.

Sources: Cursor's
[secure codebase indexing](https://cursor.com/blog/secure-codebase-indexing)
post, which started this; Ralph Merkle's original 1979 patent,
["Method of providing digital signatures"](https://patents.google.com/patent/US4309569A/en),
where the tree comes from; and
[RFC 6962](https://datatracker.ietf.org/doc/html/rfc6962) (Certificate
Transparency), which is where the leaf and node prefixes come from.
