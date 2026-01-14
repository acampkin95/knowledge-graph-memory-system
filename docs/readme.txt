Knowledge Graph Memory System

Three-tier persistent memory system for AI agents with knowledge graph.

Features

- Session Logs (hot) - Real-time agent activity streams
- Project Stores (warm) - Per-project planning, rules, memories, tasks
- Central Knowledge Graph (cold) - Master knowledge base with semantic search

Installation

npm install

Development

npm run build          # Build TypeScript
npm run typecheck      # Type checking
npm run lint          # Run ESLint
npm run lint:fix      # Fix ESLint issues
npm run format         # Format code with Prettier
npm run format:check  # Check formatting
npm run test          # Run tests

Project Structure

src/
├── db/           # Database connection and migrations
├── embedding/     # Embedding providers and caching
├── query/         # Query DSL and compiler
├── mcp/           # MCP server and tools
├── session/       # Session logging system
├── schema/        # Database schemas
├── types/         # TypeScript types
└── utils/         # Utility functions

tests/
├── unit/          # Unit tests
└── integration/    # Integration tests

Implementation Status

See implementation plan in ./ai_mdstore/04_roadmaps/ for granular tasks and quality gates.

License

MIT
