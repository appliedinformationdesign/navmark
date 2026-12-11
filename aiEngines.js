//aiEngine.js

// Registry of public AI engines + practical input limits + URL composer
export const AI_ENGINES = [
     {
          id: 'chatgpt',
          name: 'ChatGPT',
          charLimit: 1500, // practical textbox limit
          composeUrl(finalText) {
               // tested august 2025, works
               return { url:`https://chat.openai.com/?model=gpt-5&q=${encodeURIComponent(finalText)}` };
          },
     },

     {
          id: 'perplexity',
          name: 'Perplexity',
          charLimit: 1900,
          composeUrl(finalText) {
               //tested august 2025 works
               return { url: `https://www.perplexity.ai/?q=${encodeURIComponent(finalText)}` };
          },
     },
     

];

export const DEFAULT_ENGINE_ID = 'perplexity';
