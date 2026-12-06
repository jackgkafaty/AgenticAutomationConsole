/**
 * The only GraphQL document the app sends, shared with the local server, which refuses any other. It answers branch
 * protection for up to 100 repositories at once: whether an active branch ruleset applies (the organization's and
 * enterprise's included), and the classic branch protection rule count, which GitHub shows to admins.
 */
export const BRANCH_PROTECTION_QUERY = `query BranchProtection($ids: [ID!]!) {
  nodes(ids: $ids) {
    ... on Repository {
      databaseId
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
    }
  }
}`;

/** GitHub's `nodes` field takes at most 100 IDs. */
export const MAX_NODE_IDS = 100;

/** A repository's global node ID, as the REST API returns it in `node_id`. */
export const NODE_ID = /^[A-Za-z0-9_=-]{1,100}$/;
