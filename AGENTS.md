# Car Sumo Arena — Agent Instructions

## Project Goal

Build a playable browser-based 3D multiplayer
car sumo game within one evening.

Prioritize fun gameplay, simplicity, and a working
multiplayer experience over realism.

## Technology Stack

- TypeScript (strict mode)
- Three.js
- Rapier 3D physics
- Node.js
- Socket.IO
- Vite
- npm workspaces
- Docker

## Rules

- Read all documents in /docs before implementation.
- Follow the milestones in docs/ROADMAP.md.
- Implement only the requested milestone.
- Keep the project runnable after every milestone.
- Do not overengineer.
- Avoid unnecessary dependencies and abstractions.
- Keep game configuration separate from game logic.
- Use shared TypeScript types for network messages.
- The server is authoritative.
- Never trust client positions or physics state.
- Start with primitive geometry instead of 3D assets.
- Do not implement features outside the MVP.
- Run type checks and relevant tests after changes.
- Update ROADMAP.md after completing a milestone.
- Document important architectural decisions.
- Before every deployment, commit the changes and push them to origin/main.
  Verify that the revision being deployed matches the remote main branch.

## Definition of Done

A feature is complete when it works, compiles,
can be tested locally, and does not break
previously implemented functionality.