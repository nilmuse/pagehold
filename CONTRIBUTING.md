# Contributing

Contributions to Nilmuse projects are welcome, including bug reports,
feature suggestions, documentation improvements, and code changes.

## Reporting Issues

Before opening an issue, check the project documentation and existing issues.

For bug reports, include:

- The package version and relevant environment details, such as the browser,
  framework, or build tool.
- A clear description of the expected and actual behavior.
- Steps to reproduce the issue, ideally with a minimal example.

Use the project's security policy to report security vulnerabilities privately.

## Proposing Changes

Open an issue before starting substantial changes, especially those affecting
the public API, introducing breaking changes, or adding runtime dependencies.

## Local Development

Fork and clone the relevant repository, then create a branch from its default
branch. Use Node.js 24.11.0 or a newer Node.js 24 release for local development.

Install dependencies and run the project's verification command:

```bash
npm ci
npm run verify
```

Run any additional tests relevant to your changes, as defined in `package.json`.

## Pull Requests

- Keep changes focused and follow the project's existing coding conventions.
- Add or update tests and documentation where appropriate.
- Ensure the verification command passes before submitting changes.
- Avoid unrelated formatting changes, generated build output, and unnecessary
  dependencies or version bumps.
- Describe the purpose of the changes and reference related issues, if any.

Proposed changes are evaluated against the project's scope, compatibility,
and maintenance needs.

## Community and Licensing

Follow the project's Code of Conduct in all project-related interactions.

Contributions to the software are provided under the project's MIT License.
Only submit material that you have the right to contribute.
