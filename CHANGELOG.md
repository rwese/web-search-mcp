# Changelog

## [Unreleased]

## [0.9.2] - 2026-12-07

### Fixed

- Use the existing runner CA trust for authenticated OCI registry readback without weakening TLS verification.

## [0.9.1] - 2026-12-07

### Added

- Stable release OCI images with gated `latest` promotion, immutable versions, and synthetic MCP runtime checks.

### Fixed

- Recognize the configured MacBook source-tag signing identity in release verification.

## [0.9.0] - 2026-11-09

### Added

- Docker image build and Compose deployment for the MCP HTTP server, with persistent sessions and deployment documentation.
