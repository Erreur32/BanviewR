// Stand-in for tsx in the image. Node runs the TypeScript sources itself since 0.54.2, but the
// compose files written before (agents, "node --import tsx server/agent.ts") still name tsx:
// this empty module keeps them starting. Nothing is loaded.
