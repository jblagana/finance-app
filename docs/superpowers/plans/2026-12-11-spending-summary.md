# Fin.AI Spending Summary Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans to implement the tasks and verify each outcome.

**Goal:** Publish a minimized weekly overview to a user-controlled private Sheet.
**Architecture:** The browser derives a fixed-schema payload. A dedicated Worker route validates and writes one fixed range via a single-purpose Google service account.
**Tech Stack:** Fin.AI PWA, Cloudflare Worker, Google Sheets API, Node tests.
**Spec:** docs/superpowers/specs/2026-12-11-spending-summary.md

## Global Constraints
Opt-in and foreground only; one private destination; no ledger records sent; no main push or live credentials.

## Review Focus
Disabled/revoked config, offline retry, date boundaries, split expenses, server validation, and no accidental delivery to the coach or a second Sheet.

- [x] Add failing tests for aggregate privacy, date boundaries and relay rejection/acknowledgment.
- [x] Implement rollup, guarded relay, and Apps Settings controls.
- [x] Exercise the real control and upload flow with synthetic data.
- [x] Document private setup and validate without deploying or enabling sharing.
