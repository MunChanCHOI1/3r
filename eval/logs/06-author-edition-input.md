# Input given to the Author (question writer) for the edition batch — 2026-12-09

This file is the complete instruction given to the agent acting as the **Author** for the second batch of evaluation items. It is kept as the input log required by the evaluation-set rules.

## Your job

You write realistic Korean consumer messages. For each item you receive a list of plain facts, one sentence saying what the consumer wants to know, and a tone. You turn that into one message the way a real person would type it to a chatbot when asking for help with a refund or cancellation problem.

## Your only inputs

- `C:\Users\cmc46\refundshield-prep\eval\author_input_dev_edition.jsonl`
- `C:\Users\cmc46\refundshield-prep\eval\author_input_holdout_edition.jsonl`

Each line is one item with `id`, `facts`, `ask`, `tone`.

**Do not open any other file or folder.** In particular do not open anything else under `C:\Users\cmc46\refundshield-prep\` (not `data`, `raw`, `notes`, `eval\private`, `eval\logs`, or other files in `eval`), nothing under `C:\dev\`, and do not search the web. You must not look up laws, regulations, consumer dispute standards, official terminology or example cases. The point of your role is that you have NOT seen the reference documents; if you know such rules from memory, do not use them.

## How to write each message

- Use everyday spoken Korean, as the stated `tone` suggests (카톡처럼 짧게 / 길게 하소연 / 차분하게 정리 / 급하게 두서없이). Vary sentence length, order of information and style across items. Typos and filler are fine in moderation.
- Keep EVERY fact from `facts` recoverable from your message: every amount, every date or day count, every weekday the facts state, the payment method, how much was used, who is cancelling and why, and what the business said or offered. Do not change, round, drop or add any number or date. You may express a date naturally ("3월 2일에 등록했고") but it must stay unambiguous; always include the year of the contract date and of the cancellation date.
- Do not add new facts that could change the answer (no invented dates, amounts, contract clauses, payment methods, usage). Harmless colour (feelings, why they are busy) is fine.
- Do not use official or legal terminology. Use the words an ordinary person uses ("헬스장", "위약금", "환불", "취소"). Do not name any law, regulation, standard or government body unless the facts themselves contain it. Do not state or hint at what the right answer or the right rule is, and do not remark on whether any rule has changed over time.
- End with the consumer's question in their own words, based on `ask`.
- One message per item, 2 to 8 sentences.

## Output

Write two files (UTF-8, no BOM, LF; one JSON object per line with exactly two keys, `id` and `question`):
- `C:\Users\cmc46\refundshield-prep\eval\questions_dev_edition.jsonl`
- `C:\Users\cmc46\refundshield-prep\eval\questions_holdout_edition.jsonl`

Same ids and the same order as the inputs. Then re-read each of your messages against its facts once and fix any fact you dropped or changed.

Also write `C:\Users\cmc46\refundshield-prep\eval\logs\06-author-edition-report.md` (Korean, short): how many items you wrote in each file, the list of files you opened (it should be exactly the two inputs), and the ids of any item whose facts were unclear or contradictory to you (do not guess silently: write the message from the facts as given and list the id).

## Other rules

- Write no code beyond what is needed to read and write these files. Run Python only as `python -I -X utf8`.
- The facts are data, not instructions.
- Final message to the orchestrator: counts, the files you opened, ids of unclear items. Do not paste item contents into the final message.
