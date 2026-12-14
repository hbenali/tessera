# Local model for the writing assistant

A free way to try Tessera's assistant (translate, reformulate, AI prompt mode, suggested replies) without an account or a
key. [Ollama](https://ollama.com) runs the model on your machine and answers the OpenAI chat API.

```sh
cd deploy/assistant
docker compose up -d
```

The first start downloads the model (`qwen2.5:3b`, about 2 GB). Then, in Tessera: **Settings > Privacy > Writing
assistant**, with address `http://localhost:11434/v1`, model `qwen2.5:3b`, key empty.

- **Quality:** `qwen2.5:3b` follows the formats well enough for every feature, including three distinct suggested replies,
  and runs on a CPU (a few seconds per answer). `MODEL=qwen2.5:0.5b docker compose up -d` (400 MB) is faster but too small:
  it echoes instructions and gives a single suggestion. A bigger model such as `llama3.1:8b` writes better text.
- **Where Tessera runs:** the browser calls the model directly, so the page's address must be allowed. The defaults cover
  `localhost` on ports 8080, 8081 and 5173. For another address: `ORIGINS=https://chat.example docker compose up -d`.
- **Privacy:** the port is bound to `127.0.0.1` (the API has no login: do not expose it). The model runs locally, so no
  text leaves the machine, including with "Suggest replies" on.
- **Stop and clean up:** `docker compose down` (add `-v` to delete the downloaded models).
