/**
 * The only GraphQL document the app sends, shared with the local server, which refuses any other. It answers branch
 * protection for many repositories at once: whether the repository is empty; whether an active branch ruleset applies
 * (the organization's and enterprise's included); the classic rule count, which GitHub shows to admins; and, only when
 * `$refs` is set because the token isn't an admin everywhere, each of the first 20 branches' classic rule, which GitHub
 * shows to non-admins too.
 */
export const BRANCH_PROTECTION_QUERY = `query BranchProtection($ids: [ID!]!, $refs: Boolean!) {
  nodes(ids: $ids) {
    ... on Repository {
      databaseId
      isEmpty
      viewerPermission
      branchProtectionRules(first: 1) {
        totalCount
      }
      rulesets(first: 100, includeParents: true, targets: [BRANCH]) {
        pageInfo {
          hasNextPage
        }
        nodes {
          enforcement
        }
      }
      refs(refPrefix: "refs/heads/", first: 20) @include(if: $refs) {
        totalCount
        nodes {
          refUpdateRule {
            pattern
          }
        }
      }
    }
  }
}`;

/** GitHub's `nodes` field takes at most 100 IDs. */
export const MAX_NODE_IDS = 100;

/** Repositories per query: small enough that a query never runs into GitHub's time limit. */
export const PROTECTION_BATCH = 50;

/** A repository's global node ID, as the REST API returns it in `node_id`. */
export const NODE_ID = /^[A-Za-z0-9_=-]{1,100}$/;
