# Product

<!-- impeccable:product-schema 1 -->

> Every fact below was inferred from the user's written brief because no one was available for the product interview. Confirm or correct them.

## Platform

web

## Users

GitHub organization admins and platform engineers who want the same Copilot agent automation in many repositories, and who later edit, run, or remove it. (Inferred.)

## Product Purpose

A local web console for GitHub Copilot agent automations in one organization. View automations is the hub: it lists every automation, and from it you edit one, run any selection, or delete any selection. Create automation configures one automation and deploys it to many repositories. Success means every bulk change is previewed, applied one repository at a time, and reported per repository.

## Operating Context

- The user enters an organization name or URL, then a token. Nothing else authenticates the app.
- Runs locally only. The Vite dev and preview servers relay requests to api.github.com, because GitHub's agent automation endpoints don't allow browser cross-origin calls. Hosted copies (GitHub Pages) are out of scope.
- Uses the public-preview Agent Automations REST API (version 2026-03-10) and the organization repositories API.

## Capabilities and Constraints

- Live GitHub data only. Mock, sample, or made-up data must never appear: not in the app, not in placeholders, and not in development harnesses.
- Never use GitHub CLI credentials, including `gh auth token`.
- Bulk create previews conflicts and blocked repositories before deploying, defaults new automations to enabled, and shows a progress bar until completion.
- The landing page is Overview: the app's logo and introduction, plus repository counts and loading progress.
- Edit works on one automation at a time. Run and delete work on any selection from the list, after a review grouped by
  name; delete also needs the organization name typed in. A run is never retried, since a retry could start a second run.
- Repository loading and repository-check progress stay visible from every page.
- Repository selection shows 50 repositories per page and supports selecting every eligible repository.
- Light and dark modes are required.

## Brand Commitments

- Built with React and Sass.
- Looks like GitHub itself: Primer colors in light and dark, a header with underline tabs, a collapsible sidebar, Box
  lists, and Primer buttons, labels, and flash messages.
- Uses Primer's system and monospace font stacks for all text and code, except the console's name on the sign-in
  screen: Mona Sans Bold, GitHub's open-source typeface, self-hosted.
- The sign-in screen's only character is GitHub's public Copilot head animation. Never use GitHub-internal code or art:
  this repository is public.
- Dropdowns open an in-app list styled with the theme tokens, not the operating system's native menu.

## Evidence on Hand

None. Don't invent customers, metrics, or screenshots.

## Product Principles

1. Show the impact before any bulk change is made.
2. Make failures impossible to miss and easy to act on.
3. Keep the token in memory only, and send it only to GitHub through the app's local server.
4. Prefer familiar, dense, scannable controls over decoration.
