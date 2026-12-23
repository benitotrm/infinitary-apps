A task browser's page asks the captain before it uses the computer's location, as it asks before the camera.
A browser fact gains the optional `locationAsk`, the page's one ask for the location waiting on the captain: its number and site.
It has a field of its own beside `ask`, since `ask`'s kinds are a closed set every view reads.
The captain answers it with the core request `inf:browser:ask` and the browser order `inf:task-browser:ask`, as any other ask.
A view without the change shows no ask, so the page's location request waits until the captain returns control, which answers it no.
A computer without the change refuses every location request as before and never sends `locationAsk`.
