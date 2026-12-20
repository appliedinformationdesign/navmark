// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2025-2027 Miles Hochstein
// Navmark by Applied Information Design · https://appliedinformationdesign.com

// aiEngines.js
// The AI chat services Discover can send a prompt to. Each one opens a
// public "prompt in the link" URL; Navmark itself sends nothing.
// charLimit is the longest prompt (in typed characters, before URL
// encoding) we let through. This is the ONLY place the limits live.
// tag is the small label on the Service button; hint is the line under
// the buttons and the button's tooltip.

export const AI_ENGINES = [
     {
          id: 'chatgpt',
          name: 'ChatGPT',
          charLimit: 4000, // Miles tested 4,000 whole, Dec 17 2026
          tag: '',
          hint: 'Works without an account. Runs the prompt right away.',
          // Builds the ChatGPT link (current domain, user's default model).
          composeUrl(text) {
               return `https://chatgpt.com/?q=${encodeURIComponent(text)}`;
          },
     },
     {
          id: 'perplexity',
          name: 'Perplexity',
          charLimit: 4000, // Miles tested 4,000 whole, Dec 17 2026
          tag: 'may need sign-in', // Dec 2026: sometimes answers signed-out users, sometimes asks to sign up
          hint: 'May ask you to sign in (free account). Runs the prompt right away.',
          // Builds the Perplexity search link that runs the prompt on open.
          composeUrl(text) {
               return `https://www.perplexity.ai/search?q=${encodeURIComponent(text)}`;
          },
     },
     {
          id: 'claude',
          name: 'Claude',
          charLimit: 4000, // Miles tested 4,000 whole, Dec 17 2026
          tag: 'sign-in',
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
