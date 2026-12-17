// aiEngines.js
// The AI chat services Discover can send a prompt to. Each one opens a
// public "prompt in the link" URL; Navmark itself sends nothing.
// charLimit is the longest prompt (in typed characters, before URL
// encoding) we let through. This is the ONLY place the limits live.

export const AI_ENGINES = [
     {
          id: 'perplexity',
          name: 'Perplexity',
          charLimit: 1900, // last confirmed Aug 2025; retest pending (Dec 2026)
          // Builds the Perplexity search link that runs the prompt on open.
          composeUrl(text) {
               return `https://www.perplexity.ai/search?q=${encodeURIComponent(text)}`;
          },
     },
     {
          id: 'chatgpt',
          name: 'ChatGPT',
          charLimit: 1500, // last confirmed Aug 2025; retest pending (Dec 2026)
          // Builds the ChatGPT link (current domain, user's default model).
          composeUrl(text) {
               return `https://chatgpt.com/?q=${encodeURIComponent(text)}`;
          },
     },
];

export const DEFAULT_ENGINE_ID = 'perplexity';

// Returns the engine with this id, or the default one if the id is unknown.
export function getEngine(id) {
     return (
          AI_ENGINES.find((e) => e.id === id) ||
          AI_ENGINES.find((e) => e.id === DEFAULT_ENGINE_ID) ||
          AI_ENGINES[0]
     );
}
