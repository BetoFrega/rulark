# Slice 6: Each product shows marks from its own repository

Status: accepted (2026-12-24) · Decided by: Beto Frega, who approved RULARK-085, RULARK-086 and version 3 of RULARK-027 · Built before [slice 5](slice-5.md), which needs it · Architecture: [ADR 0004](../adr/0004-status-evidence-from-ci.md) and [ADR 0007](../adr/0007-send-status-action.md)

## Usable result
The PO connects BetoFrega/tudo-macae to Tudo Macaé without a deploy. From then on, each Rule of Tudo Macaé shows whether it is Merged, Deployed and Tested, as the Rules of Rulark do.

## Scope
The Rules are the contract; read them in Rulark. This table says which ticket builds each one.

| Ticket | Rules |
| --- | --- |
| [01](../../.scratch/slice-6/issues/01-connect-a-repository.md): a person or an agent connects a repository to a product | [027 v3](https://rulark.frega.workers.dev/rules/RULARK-027), [085](https://rulark.frega.workers.dev/rules/RULARK-085), [086](https://rulark.frega.workers.dev/rules/RULARK-086) |
| 01, for several products: they can have the same repository, and each counts only what the workflow sent for it | [099](https://rulark.frega.dev/rules/RULARK-099) |
| [02](../../.scratch/slice-6/issues/02-send-from-any-repository.md): any repository can send its evidence, Playwright tests included | None new: [020](https://rulark.frega.workers.dev/rules/RULARK-020), [022](https://rulark.frega.workers.dev/rules/RULARK-022) and [023](https://rulark.frega.workers.dev/rules/RULARK-023) hold for more repositories |
| [03](../../.scratch/slice-6/issues/03-connect-tudo-macae.md): Tudo Macaé sends its evidence | None: it is work in the other repository |

01 comes first, then 02, then 03.

## Trust
A person connects a repository by its owner and name, and nothing proves that the repository is theirs. So both sides have to agree: Rulark says which repository the product has, and the repository's workflow says which product it sends to. The GitHub Actions token proves which repository is speaking. Whoever connects someone else's repository receives nothing from it.

## Out of this slice
- Several repositories for one product.
- Who may connect a repository: slice 5 gives that to the Administers role (RULARK-040). Until then, everyone on the allowlist can.
- A GitHub App.

## Assumptions
The Rules do not cover these cases. Each is easy to change.

- The product shows its repository and who connected it, and `list_products` returns the repository, so an agent finds its product by the repository it works in.
- Rulark learns GitHub's numeric id of the repository from the first evidence it accepts. From then on only that id counts, so a rename keeps the connection and nobody gains it by taking the old name.
- Disconnecting hides the marks and keeps the stored evidence. They come back after the same repository is connected again and sends evidence.
- Only slice 5 opens Rulark to people who do not know each other. Someone could then connect another person's repository in their own space first and keep its owner from connecting it in another, although they would receive nothing. Slice 5 has to settle that.
- Every push to `main` stores the list of merged pull requests again. For a repository with 600 of them and 30 pushes a day, that is about 1 MB a day before compression. The quota warning of slice 5 (ticket 09) tells when it matters.

## Exposure
No flag. Merging to `main` updates Rulark's own Rulark. The migration connects each repository that already sent evidence to the product whose Rules that evidence names, so the marks of Rulark survive the deploy.
