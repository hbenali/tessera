# Local model for the writing assistant

A free way to try Tessera's assistant (translate, reformulate, AI prompt mode, suggested replies) without an account or a
key. [Ollama](https://ollama.com) runs the model on your machine and answers the OpenAI chat API.

```sh
cd deploy/assistant
docker compose up -d
```

The first start downloads the model (`qwen2.5:0.5b`, about 400 MB). Then, in Tessera: **Settings > Privacy > Writing
assistant**, with address `http://localhost:11434/v1`, model `qwen2.5:0.5b`, key empty.

- **Quality:** the default model is tiny, so it is fast on a CPU and good enough to see every feature work, but its
  suggestions are rough. `MODEL=llama3.2:3b docker compose up -d` gives much better text (about 2 GB, slower on a CPU).
- **Where Tessera runs:** the browser calls the model directly, so the page's address must be allowed. The defaults cover
  `localhost` on ports 8080, 8081 and 5173. For another address: `ORIGINS=https://chat.example docker compose up -d`.
- **Privacy:** the port is bound to `127.0.0.1` (the API has no login: do not expose it). The model runs locally, so no
  text leaves the machine, including with "Suggest replies" on.
- **Stop and clean up:** `docker compose down` (add `-v` to delete the downloaded models).
