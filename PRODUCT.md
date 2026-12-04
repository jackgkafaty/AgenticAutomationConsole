# Product

<!-- impeccable:product-schema 1 -->

> Every fact below was inferred from the user's written brief because no one was available for the product interview. Confirm or correct them.

## Platform

web

## Users

GitHub organization admins and platform engineers who want the same Copilot agent automation in many repositories, and who later edit or remove it. (Inferred.)

## Product Purpose

A local web console for GitHub Copilot agent automations in one organization: create an automation once and deploy it to many repositories, edit one automation, or delete automations by exact name across repositories. Success means every bulk change is previewed, applied one repository at a time, and reported per repository. (Inferred.)

## Operating Context

- The user enters an organization name or URL, then a token. Nothing else authenticates the app.
- Runs locally with a loopback API companion, because GitHub's agent automation endpoints don't allow browser cross-origin calls. GitHub Pages hosting is planned later.
- Uses the public-preview Agent Automations REST API (version 2026-03-10) and the organization repositories API.

## Capabilities and Constraints

- Live GitHub data only. Mock or sample data must never appear.
- Never use GitHub CLI credentials, including `gh auth token`.
- Bulk create previews conflicts and blocked repositories before deploying, defaults new automations to enabled, and shows a progress bar until completion.
- Edit works on one repository at a time. Bulk delete matches the exact automation name and type, and lists only the
  repositories where GitHub returns that automation.
- Repository selection shows 50 repositories per page and supports selecting every eligible repository.
- Light and dark modes are required.

## Brand Commitments

- Built with React and Sass.
- Uses the Clawpilot theme tokens: warm off-white or charcoal grounds and one crimson accent.
- Uses GitHub's fonts: Mona Sans (self-hosted) for display headings, and Primer's system and monospace stacks for UI
  text and code.
- Dropdowns open an in-app list styled with the theme tokens, not the operating system's native menu.

## Evidence on Hand

None. Don't invent customers, metrics, or screenshots.

## Product Principles

1. Show the impact before any bulk change is made.
2. Make failures impossible to miss and easy to act on.
3. Keep the token in memory only, and send it only to GitHub through the local companion.
4. Prefer familiar, dense, scannable controls over decoration.
