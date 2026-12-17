// aiEngines.js
// The AI chat services Discover can send a prompt to. Each one opens a
// public "prompt in the link" URL; Navmark itself sends nothing.
// charLimit is the longest prompt (in typed characters, before URL
// encoding) we let through. This is the ONLY place the limits live.
// hint is shown next to the Service buttons and as their tooltip.

export const AI_ENGINES = [
     {
          id: 'chatgpt',
          name: 'ChatGPT',
          charLimit: 1500, // last confirmed Aug 2025; retest pending (Dec 2026)
          needsSignIn: false,
          hint: 'Works without an account. Runs the prompt right away.',
          // Builds the ChatGPT link (current domain, user's default model).
          composeUrl(text) {
               return `https://chatgpt.com/?q=${encodeURIComponent(text)}`;
          },
     },
     {
          id: 'perplexity',
          name: 'Perplexity',
          charLimit: 1900, // last confirmed Aug 2025; retest pending (Dec 2026)
          needsSignIn: true, // Dec 2026: signed-out users get "Sign up and repeat your request"
          hint: 'Sign in to Perplexity first (free account). Runs the prompt right away.',
          // Builds the Perplexity search link that runs the prompt on open.
          composeUrl(text) {
               return `https://www.perplexity.ai/search?q=${encodeURIComponent(text)}`;
          },
     },
     {
          id: 'claude',
          name: 'Claude',
          charLimit: 4000, // no limit observed on the web (Nov 2026); not yet tested by us
          needsSignIn: true,
          hint: 'Sign in to Claude first (free account). Fills in the prompt; press Send there.',
          // Builds the Claude new-chat link; Claude pre-fills and waits for Send.
          composeUrl(text) {
               return `https://claude.ai/new?q=${encodeURIComponent(text)}`;
          },
     },
];

export const DEFAULT_ENGINE_ID = 'chatgpt';

// Returns the engine with this id, or the default one if the id is unknown.
export function getEngine(id) {
     return (
          AI_ENGINES.find((e) => e.id === id) ||
          AI_ENGINES.find((e) => e.id === DEFAULT_ENGINE_ID) ||
          AI_ENGINES[0]
     );
}
