# Ask Kosh: the private AI assistant

Ask Kosh answers questions about your money in plain words, for example:

- "How much have I spent this month?"
- "Can I afford ₹40,000 in January?"
- "What's due before my next salary?"
- "Who owes me money?" · "How much did I spend on Swiggy in November?"

Open it with the sparkle button at the top of any page, or **Overview → Ask Kosh**
in the menu.

## How it keeps your data private and the numbers right

- **The AI runs on your laptop** through [Ollama](https://ollama.com). Your
  questions and figures never leave the laptop. Ollama only listens on the laptop
  itself (`127.0.0.1:11434`), and your phone reaches it through Kosh, over Tailscale.
- **It never reads your database and never makes up numbers.** It can only call
  read-only "tools" that return figures Kosh already shows on its pages (Expenses,
  Safe to spend, Upcoming obligations, Credit cards, Loans, People, Investments,
  Leaks, month plans). Sums go through a calculator tool, not the model's head.
  Each answer lists the pages it looked at, linked, so you can check.
- **It can't change anything.** To record something, use **+** or the page.
- Chats are kept only in the open browser tab and are not saved by Kosh.

"Can I afford X" uses a fixed calculation, not the AI's guess:

- **This month:** safe to spend until salary (cash in bank and wallet minus every
  payment due before salary), minus the purchase, compared with your usual
  day-to-day spending until salary.
- **A future month:** your usual salary (Month-end Close → Salary), minus every SIP,
  RD, EMI, premium, bill and repayment due that month and card spends already
  billed to it, minus your average day-to-day spending of the last 3 months (rent
  and premiums left out, since they are commitments). This is an **estimate**.

## Set up on the Windows laptop (about 15 minutes, once)

Your laptop (RTX 4060 with 8 GB, 24 GB RAM) runs the recommended model,
**qwen3:8b** (about 5.2 GB), fully on the graphics card.

1. Update Kosh as usual (see [LAPTOP_SETUP.md](LAPTOP_SETUP.md#keeping-your-history-safe)).
2. Double-click `scripts\windows\setup_ai.bat`. It:
   1. installs Ollama with `winget` (or tells you to download it from
      <https://ollama.com/download/windows>),
   2. starts it, and
   3. downloads `qwen3:8b`. The first download takes 5 to 20 minutes.
3. Open Kosh → **Ask Kosh**. The bar at the top should say
   *Running privately on this laptop with qwen3:8b*.

Ollama adds itself to Windows start-up, so after this it is always ready when Kosh is.

The first question after a restart takes 10 to 30 seconds while the model loads
onto the graphics card; later answers usually take a few seconds. The model stays
loaded for 30 minutes after the last question, then frees the graphics card.

### Keep the NVIDIA driver current
Ollama needs NVIDIA driver 551.61 or newer to use the RTX 4060. Update it from
**NVIDIA App** or <https://www.nvidia.com/drivers>. Without it, answers still work but
run on the processor and are much slower.

### Other models
- Lighter and faster: `scripts\windows\setup_ai.bat qwen3:4b`
- Alternative: `scripts\windows\setup_ai.bat llama3.1:8b`

You can also pick any downloaded model in **Ask Kosh → Assistant settings**.
Qwen3 8B was the best local model of its size at choosing tools in
[Docker's tool-calling test](https://www.docker.com/blog/local-llm-tool-calling-a-practical-evaluation/).

## Switching to Claude later (optional, paid, online)

Claude gives better answers, but your question and the figures the assistant looks
up are sent to Anthropic, and it is billed per use.

1. Create an API key at <https://console.anthropic.com> (needs a paid API account,
   separate from a claude.ai subscription).
2. Add a line to `kosh.env` in the Kosh folder: `ANTHROPIC_API_KEY=sk-ant-...`
3. Install the client once: open Command Prompt in the Kosh folder and run
   `backend\.venv\Scripts\pip install anthropic`
4. Restart Kosh, open **Ask Kosh → Assistant settings → Claude (online)** and Save.

The default Claude model is `claude-opus-5-5`; you can change it there. Switch back
to **On this laptop** at any time.

## Troubleshooting

| What you see | Fix |
|---|---|
| "Ollama isn't running on this laptop" | Start **Ollama** from the Start menu, or run `setup_ai.bat` again. |
| "the model qwen3:8b isn't downloaded" | Run `ollama pull qwen3:8b` in Command Prompt, or `setup_ai.bat`. |
| Answers take over a minute | Update the NVIDIA driver; close games or other GPU apps; or switch to `qwen3:4b`. |
| An answer looks wrong | Open the linked page under the answer. The page is always the source of truth. Ask again more specifically (name the month). |

Settings read from `kosh.env` (all optional): `KOSH_OLLAMA_MODEL`, `KOSH_OLLAMA_URL`
(default `http://127.0.0.1:11434`), `KOSH_AI_PROVIDER` (`ollama`, `claude`, `off`),
`KOSH_CLAUDE_MODEL`, `ANTHROPIC_API_KEY`. Choices saved in Assistant settings win.
