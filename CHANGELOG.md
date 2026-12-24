# Changelog

All notable changes to this repository are recorded here.

The format follows the principles of [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Version numbers describe the public repository and workflow contract, not the private hosted service.

## Unreleased

- Add ecommerce planning v1 to the SDK, CLI, MCP, workflow Skill and local mock. Support agent-directed campaigns, optional hosted plans and mandatory A+ review. Include a [developer guide](DEVELOPER.md) and [three-placement example](examples/ecommerce-external.json).

- Align MCP model fields and Skill guidance with live one-click storyboard inputs, template resolutions, early Pro depth capture and Canvas frame ordering.

- Add runtime capability lookup, four script presets, discovery, Pro operations, Lite copy compilation, project and asset tools, canvas video and reference image transfer.
- Verify workflow arguments before dispatch and cover client routes with local stdio integration tests.

- Write commands report the idempotency key before sending the request. SDK and MCP errors include the key used for the attempted write.
- Authenticated requests require HTTPS or loopback HTTP with a test key, have configurable deadlines, and reject redirects. CLI image downloads are streamed with a 40 MiB limit.
- The mock now rejects unknown routes and supports direct upload renewal. Conformance tests exercise the compiled CLI, SDK, and stdio MCP.
- Updated the locked Hono and Hono Node server security fixes.

## [0.1.0] - 2026-11-03

### Added

- Public `aidesigner-workflow/v1` contracts and workflow Skill.
- JSON Schemas and examples for image generation, jobs, video remake plans, and ecommerce module plans.
- Hosted Agent API client, CLI, and local stdio MCP server.
- Independent provider-adapter interfaces and example documentation.
- Local mock server and conformance tests.
- Public security, contribution, conduct, and license documentation.
