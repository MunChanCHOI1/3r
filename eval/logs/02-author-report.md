# Author 작업 보고 — 2026-12-08

## 작성 수
- `questions_dev.jsonl`: 28개 (dev-01 ~ dev-28)
- `questions_holdout.jsonl`: 13개 (hold-01 ~ hold-13)
- 두 파일 모두 입력과 같은 id, 같은 순서. UTF-8(BOM 없음), LF, 줄마다 `id`, `question` 두 키만 있음.

## 열어 본 파일
- `C:\Users\cmc46\refundshield-prep\eval\logs\02-author-input.md` (지시 파일)
- `C:\Users\cmc46\refundshield-prep\eval\author_input_dev.jsonl`
- `C:\Users\cmc46\refundshield-prep\eval\author_input_holdout.jsonl`

입력 파일은 위 두 개뿐이고, 그 밖의 파일·폴더나 웹은 보지 않음. 출력 파일 검증(JSON 파싱, id 순서, BOM/CRLF 확인)은 `python -I`로 함.

## 사실이 불분명하거나 모순된 항목
- hold-12: 사실 자체가 "모름"뿐임(이사 날짜, 취소 연락 날짜, 계약금 액수와 결제 방법 모두 모름). 모순은 아니지만 정보가 거의 없어서 사실 그대로 '모른다'고만 쓰고 숫자는 지어내지 않음.

그 밖의 항목은 사실끼리 계산이 맞는지 확인했고 모순은 찾지 못함(예: dev-01 226,000원, dev-03 528,000원, dev-07 8,190,000원, dev-12 3,940,000원, dev-28 137,500원, hold-08 220,000원).
