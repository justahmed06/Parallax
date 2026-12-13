/**
 * Release authority policy.
 *
 * This release of Parallax is a decision-support and investigation system, not an implementation-authorization system. Human
 * approval means "selected for further consideration"; it certifies neither the generated statements nor any change. Exports are
 * Product Evolution Briefs, in which nothing generated is an instruction.
 *
 * The implementation-authorization architecture (scope adoption, authorized scope, execution packs v3) is kept in the code for a
 * future release but is unreachable: every approval and export route checks this policy on the server, and `buildPack` refuses to
 * run under it. Enabling implementation authority is a code change with its own review, not a runtime setting.
 */
export interface ReleasePolicy {
  readonly implementationAuthority: boolean;
}

export const RELEASE_POLICY: ReleasePolicy = Object.freeze({ implementationAuthority: false });

export const AUTHORITY_DISABLED_MESSAGE =
  "This release of Parallax does not authorize implementation. Selected proposals are exported as Product Evolution Briefs for independent assessment; execution packs and adoption of generated lines are unavailable.";

/** What a reviewer's approval means in this release (stored on new approvals and shown in briefs). */
export const APPROVAL_MEANING = "selected_for_consideration" as const;
