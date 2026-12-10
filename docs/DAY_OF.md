# 당일(12/10) 선택과 시작 순서

> **이름 안내 (2026-12-10)**: 이 문서는 사전 준비 단계의 기획 기록입니다. 기획 단계 이름은 "환불방패"였고, 제출 서비스 이름은 **3R (Reference · Refund · Referee)** 입니다. 본문은 준비 당시 그대로 둡니다.

12/10 아침에 받은 안내 자료(`AutoRAG_Hackathon_2026.pdf`, 15쪽)를 반영했습니다. **시각과 순서는 이 문서가 다른 문서보다 우선합니다.** 다른 문서의 "13:20"은 13:00, "18:00 마감"은 17:40으로 읽습니다.

**12/10 오전 확정 (사용자 결정)**: 제출안은 **환불방패**입니다. 대회 모델은 **`qwen4-max`**이고 `~/refundshield-index-tei/config.qwen.json`을 그 모델로 바꿔 두었습니다(아래 본문의 `qwen3.7-plus`는 `qwen4-max`로 읽습니다. 증거함 작업 공간 세 곳의 설정은 그대로). 두 키(`DASHSCOPE_API_KEY`, `GEMINI_API_KEY`)는 사용자 환경 변수에 들어 있고 각각 한 번 호출해 확인했습니다. 확대 기능은 **구간표 나란히 보기**와 **AutoRAG Agent 교차 검증 카드**를 넣고, **약관·업체 답장 원문 대조**는 15:20에 결과 표가 나와 있을 때만 시작합니다(상세 `REFUND_SHIELD_OVERVIEW.md` 4-3). 현장 Wi-Fi가 오전 실행 중 여러 번 끊겼으므로 모델 호출에는 처음부터 재시도를 넣습니다.

## 1. 안내 자료로 확정된 것

| 항목 | 내용 |
| --- | --- |
| 일정 | 9:00 입장, 10:00~12:10 키노트(필수), 12:10~13:00 점심·오프닝, **13:00~17:40 개발**, **17:40 제출**, 17:40~18:20 1차 심사, 18:20~19:00 결선, 19:20 종료. 14:20~14:40 AutoRAG 세션(E5)은 선택 참가 |
| 사전 준비 | 서비스 코드 작성만 금지. 기획·설계 문서, 데이터, 평가셋, 환경·SDK 설치, 모델 다운로드, 색인·임베딩은 가능. 저장소는 당일 새로 생성, 결선 팀은 **13:00 이후 커밋 기록**을 확인. 사전 작성 코드와 마감 후 커밋은 심사 제외 가능 |
| API 키 | 팀당 1개, **12/9에 이메일로 발송됨**. 크레딧 1인당 US$100, 12/10까지. 팀 밖 공유 금지 |
| 모델 | 제한 없음. 제공 Qwen API도 크레딧 안에서 모델 제한 없음. 다른 모델 비용은 참가자 부담 |
| 도구·배포 | AI 코딩 도구(Claude Code 등) 사용 가능. 배포 위치 자유 |
| 제출 | 17:40까지 트랙별 구글 폼, **팀당 1회** 대표자 제출(링크는 Discord 공지 채널). 폼 항목: 사용 모델과 용도(모델별 한 줄), AutoRAG Agent 사용 위치, 영상 링크. 발표 자료와 실행 파일은 받지 않음 |
| 영상 | 필수, **3분 이하, YouTube 링크**(일부 공개 가능). 실제 서비스가 동작하는 화면 필수 |
| 저장소 | **마감 시점에 공개**. README에 해결할 문제, 사용 모델, 실행 방법, AutoRAG Agent 사용 위치 |
| 심사 | 심사위원 4명(AutoRAG 팀 리드와 개발 실무 책임자, 브레인크루 대표, 알리바바 클라우드 AI SA). **개발 시간 중 팀을 돌며 진행 상황을 보고 평가에 반영**. 결선은 트랙별 5팀, 팀당 3분 발표, 시연은 제출 영상으로 대신, 시간이 되면 질의응답 |
| 현장 | 코엑스 3층 E6. **책상에 전원 없음**(방석 주변 멀티탭만). 완충과 보조배터리, 키노트 때 충전. Wi-Fi는 입장 때 받는 이용권 카드. Discord 공지 채널 확인 필수 |

**심사 기준 (자유 아이디어 100점 + 가산점 최대 20점)**

| 항목 | 점수 | 보는 것 |
| --- | --- | --- |
| 문제 정의와 실용성 | 40 | 실제로 필요한 문제인지, 대상 사용자가 분명한지 |
| 완성도와 시연 | 40 | 실제로 동작하는지, 핵심 기능이 영상에서 보이는지, 검색과 모델 구성이 문제에 맞는지 |
| 기술 설계 설명 | 20 | 영상과 README로 문제와 결과 전달 |
| 가산점: Qwen API | +10 | 영상에 제공 Qwen API를 실제로 호출하는 장면. README와 폼에 사용 모델과 용도 |
| 가산점: AutoRAG Agent | +10 | **서비스가** AutoRAG Agent를 실제로 호출하고 그 장면이 영상에 나옴. 설치만 함, 개발 중 코딩 도구로만 사용, AutoRAG 1.x만 사용은 불인정 |

**제공 모델 (Model Studio 공식 문서, 12/10 확인)**: `qwen4-max`(최고 성능), `qwen3.7-plus`(기본 권장), `qwen3.8-flash`(저비용) 모두 컨텍스트 100만 토큰. 가격은 국제 리전 기준 `qwen4-max` 입력 100만 토큰당 $1.5·출력 $4.5, `qwen3.7-plus` 입력 $0.4·출력 $1.6(입력 25.6만 토큰 이하 구간). 키는 리전에 묶여 있어 다른 리전 주소로 부르면 401이 납니다. 접속 주소는 키 메일에 적힌 것을 씁니다(문서상 싱가포르는 `https://dashscope-intl.aliyuncs.com/compatible-mode/v1` 또는 작업 공간 전용 주소).

## 2. 안내 자료가 바꾸는 판단

- **선택**: 100점 중 40점이 "실제로 필요한 문제, 분명한 사용자"입니다. 실제 공공 고시와 실제 소비자 문제를 다루는 환불방패가 합성 데이터인 증거함보다 유리합니다. 증거함의 강점(가명화, 주입 표시, 전송량 계량)은 배점 항목에 없습니다. **권고는 환불방패**이고 결정은 사용자 몫입니다.
- **환불방패 안에서 금액과 판을 고를 필요가 없습니다.** 한 서비스에 장면 둘로 넣습니다: 헬스장 환불 금액(누구나 겪는 문제), 개정 전후에 걸친 예식장 계약(두 판을 나란히 보이고 확인을 요구). 뒤 장면은 사전 실행에서 AutoRAG 그대로가 두 번 모두 0/8이었던 부분이라 "핵심 기능이 영상에서 보이는지"에 맞습니다.
- **AutoRAG Agent 호출은 조건부 마지막 단계가 아니라 1단계 필수**입니다. 서비스가 호출하고 영상에 나와야 10점입니다. `createAutoRAGLite` 검색만으로 인정되는지는 오프닝에서 물어보되, 답과 무관하게 에이전트 호출(`AutoRAGAgent` 또는 `autorag search`)을 화면에 보이는 단계로 넣습니다. 빠른 주 경로는 Lite 검색과 Qwen, 에이전트는 "근거 다시 찾아 확인"과 후속 질문에 씁니다(12/9 연습에서 에이전트 한 번에 58~166초였으므로 주 경로에 두면 시연이 느려짐. 대회 모델에서 다시 잼).
- **증거함을 고를 때도 같은 조정을 합니다.** `AutoRAGAgent` 후속 질문 탭(내보낸 증거 팩 폴더만 읽음)을 조건부 4단계에서 1단계 바로 뒤로 올리고, Qwen 호출 장면은 송신 게이트웨이의 요청 기록으로 보입니다. 표는 세 줄(전부 넣기, AutoRAG 그대로, 증거함)과 두 번째 분야 한 줄로 줄입니다. 상세는 PREP_NOTES 7-2 앞과 10번 아래, IDEA_OVERVIEW 4-2에 적었습니다.
- **화면에 호출 기록을 보입니다.** Qwen API 호출(모델 ID, 용도)과 AutoRAG Agent 호출이 실제로 일어나는 장면이 영상에 있어야 두 가산점을 받습니다.
- **평가 표는 줄입니다.** 배점에 벤치마크 항목이 없고 표는 "기술 설계 설명 20"과 "구성이 문제에 맞는지"를 받칩니다. 당일 표는 세 줄(Qwen 단독, AutoRAG 그대로, 환불방패)과 홀드아웃 한 줄이면 됩니다. BM25, 사용자식 찾기, 전부 넣기 줄은 시간이 남을 때만 합니다.
- **"컨텍스트에 안 들어간다"는 주장은 쓸 수 없습니다.** 모든 주력 모델이 100만 토큰이라 환불방패 코퍼스 전체(0.94MB)가 들어갈 가능성이 높습니다. 대신 문항마다 전체를 보내는 비용과 시간, 인용·금액 검증, 판 표시를 말합니다. 실제 토큰 수와 비용은 당일 재서 적습니다.
- **순회 심사 대비**: 14:00 전후부터 화면에서 사건 하나가 끝까지 돌아가는 상태를 유지하고, 30초 설명(누가 겪는 문제인지, 지금 되는 것, AutoRAG Agent를 쓰는 곳)을 준비합니다.
- **AutoRAG 팀이 심사합니다.** "AutoRAG보다 낫다"가 아니라 "AutoRAG Agent 위에 무엇을 얹었고 그 차이가 어디서 났는지"로 말합니다(기존 원칙 그대로).
- **전원이 없습니다.** 배터리로 돌리므로 현장에서 색인을 다시 만들지 않습니다. 배터리 사용 시 절전 대기 시간이 3분으로 잡혀 있어(아래 3번) 그대로 두면 백그라운드 실행이 끊깁니다.

## 3. 준비 상태 (12/10 00:02~00:25 점검, 절전·설정 파일·증거함 복사 연습은 07:55~08:25)

세 선택지(환불방패, 증거함 기존 데이터, 증거함 확장 데이터) 모두 고르는 즉시 4번의 같은 순서로 시작할 수 있습니다. 남은 것은 키와 절전 설정뿐이고 둘 다 선택과 무관합니다.

| 항목 | 결과 |
| --- | --- |
| 도구 | Node v24.22.1, npm 12.2.0, `@autorag/librarian` 2.16.1, `@nomadamas/minsync-native` 0.7.6, git, Python, cargo, OBS, ffmpeg 모두 있음 |
| 데이터 해시 목록 | 여섯 개 모두 통과(증거함 84·386·54, 환불방패 113·64·21) |
| 색인 | 작업 공간 여덟 곳 `success`·`stale: false`. 데몬을 켠 질의는 질의 전용 네 곳 모두 5건, 질의 뒤 설정 파일 그대로 |
| 오프라인 설치 | npm 캐시가 지워져 있어 다시 채움. 새 폴더에서 오프라인 실제 설치 29초, `createAutoRAGLite`와 `AutoRAGAgent` 불러와짐 |
| 현행 고시 번호 | 12/10 00:20 확인: 제2025-14호 그대로 |
| GitHub | `gh` 로그인과 `repo` 권한 있음. 커밋 신원은 4번 ③이 저장소에만 넣음 |
| 대회 모델 설정 파일 | 질의 작업 공간 네 곳에 `config.qwen.json` 준비(08:20). 그 파일로 네 곳 모두 검색됨 |
| 복사 연습 | 환불방패, 증거함 기존, 증거함 확장+두 번째 분야 모두 임시 폴더에서 복사해 해시 목록 통과(136·88·449개 파일). 연습 폴더는 지움 |
| **절전** | 전원 연결 시 꺼짐. **배터리 사용 시 3분 뒤 대기 모드** → 아래 명령으로 끔(시스템 설정이라 사용자가 실행) |
| **대회 키** | 환경 변수에 아직 없음. 12/9 메일 확인 필요 |
| 배터리 | 100%(07:55) |

```powershell
powercfg /change standby-timeout-dc 0
```

**집을 나서기 전 사용자가 할 일**: 키 메일 확인, 충전기와 보조배터리, Discord 입장(안내 자료 5쪽 QR), YouTube 로그인 확인(영상 업로드용).

## 4. 시작 순서

**13:00 전에 해도 되는 것**: 키를 환경 변수에 넣기, 모델 설정과 `autorag health`, 모델별 응답 시간 한 번 재기, 데몬 켜기, 색인 확인, 저장소 이름 정하기. 결과 표에 넣을 실행은 13:00 뒤에 합니다. **13:00 뒤에만**: 저장소 생성, 코드, 프롬프트, 스키마, 평가 스크립트.

| 값 | 환불방패 | 증거함 기존 | 증거함 확장 |
| --- | --- | --- | --- |
| `$ws` (질의 작업 공간) | `refundshield-index-tei` | `jeunggeoham-index-tei` | `jeunggeoham-index-ext-tei` |
| `$src` (준비물) | `refundshield-prep` | `jeunggeoham-prep` | `jeunggeoham-ext` |
| 시험 질의 | "헬스장 환불" | "다음 주에 사람 보낼게요" | 같음 |
| 복사 명령 | 아래 ③의 해당 블록 | 같음 | 같음 |
| 마지막 한 번만 돌릴 자료 | 홀드아웃 문항(`eval/`) | 없음 | 두 번째 분야(`jeunggeoham-index-domain2-tei`) |

① 데몬과 색인 (인터넷이 될 때)

```powershell
$mb="$HOME\.autorag\bin\minsync.exe"; $w="$HOME\refundshield-index\.autorag\minsync"
Start-Process -FilePath $mb -ArgumentList 'serve','--port','39268','--idle-timeout','0' -WorkingDirectory $w -WindowStyle Hidden
Start-Process -FilePath $mb -ArgumentList 'serve','--sparse','--port','39264','--idle-timeout','0' -WorkingDirectory $w -WindowStyle Hidden
Get-NetTCPConnection -State Listen -LocalPort 39268,39264      # 두 줄이 나와야 함
$ws="$HOME\refundshield-index-tei"; $env:AUTORAG_CONFIG="$ws\config.json"; Set-Location $ws
autorag lite status --json; autorag lite retrieve "헬스장 환불" --top-k 5 --json
```

② 모델 설정: 질의 작업 공간 네 곳(환불방패, 증거함 기존, 확장, 두 번째 분야)에 `config.qwen.json`을 만들어 두었습니다(12/10 아침). 원래 `config.json`에 대회 모델 블록을 더한 사본이고 `config.json`과 색인 설정은 그대로입니다. 내용: 모델 `qwen3.7-plus`, 주소 `https://dashscope-intl.aliyuncs.com/compatible-mode/v1`, 키 변수 이름 `DASHSCOPE_API_KEY`, 결정도 같은 모델, 웹 검색 끔. 키 값은 사용자가 환경 변수에 직접 넣습니다.

```powershell
$env:AUTORAG_CONFIG="$ws\config.qwen.json"; Set-Location $ws
autorag health --json      # probe.ok 가 true 여야 함
```

키 메일의 주소가 다르거나 모델을 바꿀 때 (문자열 한 곳만 바꿈)

```powershell
$cfg="$ws\config.qwen.json"
(Get-Content $cfg -Raw).Replace('https://dashscope-intl.aliyuncs.com/compatible-mode/v1','<메일의 주소>') | Set-Content $cfg -Encoding utf8
(Get-Content $cfg -Raw).Replace('qwen3.7-plus','<다른 모델 ID>') | Set-Content $cfg -Encoding utf8
```

- 이 파일로 네 곳 모두 검색 5건 반환, 색인 설정 그대로임을 확인했습니다(각 1회). `autorag health`는 설정을 읽고 모델을 `dashscope / qwen3.7-plus`로 인식한 뒤 키가 없다는 사유(`auth_missing`)로 멈췄습니다. 대회 모델 호출은 키를 넣은 뒤 처음 확인합니다.
- `autorag health`가 이 모델의 컨텍스트를 12.8만 토큰, 출력 상한을 16,384로 잡고 있었습니다(기본값으로 보임). 에이전트 실행에는 지장이 없을 것으로 보지만 확인하지 못했고, 전부 넣기 줄은 에이전트가 아니라 직접 호출로 잽니다.
- 서비스 코드와 "AutoRAG 그대로" 실행 모두 이 파일을 씁니다. 웹 검색을 켜고 재려면 파일의 `webSearch`를 `true`로 바꿉니다.
- 직접 호출에는 출력 상한을 두지 않거나 3만 이상으로 두고, 429에는 기다렸다 다시 보냅니다(PREP_NOTES 9-3).

③ 13:00 이후 저장소와 첫 커밋. 앞부분과 뒷부분은 공통이고 가운데만 고른 안의 것을 씁니다. 세 경우 모두 12/10에 임시 폴더에서 복사해 해시 목록 통과를 확인했습니다.

```powershell
# 공통 앞부분
Set-Location C:\dev\repos; gh repo create <repo> --public --clone; Set-Location C:\dev\repos\<repo>
$u=gh api user --jq '.login'; $id=gh api user --jq '.id'
git config user.name $u; git config user.email "$id+$u@users.noreply.github.com"
$sha="C:\dev\tools\git-2.53.0.windows.3\usr\bin\sha256sum.exe"; $doc="C:\dev\repos\AutoRAG"
New-Item -ItemType Directory docs | Out-Null
```

```powershell
# 환불방패
$src="$HOME\refundshield-prep"
Copy-Item -Recurse "$src\data" .\data; Copy-Item -Recurse "$src\eval" .\eval
Copy-Item "$src\MANIFEST.sha256","$src\MANIFEST-edition.sha256" .
Copy-Item "$doc\*.md" .\docs\ -Exclude AGENTS.md,CROSS_REVIEW_PROMPT.md
& $sha -c --quiet MANIFEST.sha256; & $sha -c --quiet MANIFEST-edition.sha256      # 출력이 없으면 통과
```

```powershell
# 증거함, 기존 데이터
$src="$HOME\jeunggeoham-prep"
Copy-Item -Recurse "$src\data" .\data
Copy-Item "$src\labels.jsonl","$src\issues.json","$src\cases.json","$src\MANIFEST.sha256" .
Copy-Item "$doc\DAY_OF.md","$doc\IDEA_OVERVIEW.md","$doc\PREP_NOTES.md" .\docs\
& $sha -c --quiet MANIFEST.sha256
```

```powershell
# 증거함, 확장 데이터와 두 번째 분야
Copy-Item -Recurse "$HOME\jeunggeoham-ext\*" .
Copy-Item -Recurse "$HOME\jeunggeoham-domain2" .\domain2
Copy-Item "$doc\DAY_OF.md","$doc\IDEA_OVERVIEW.md","$doc\PREP_NOTES.md" .\docs\
& $sha -c --quiet MANIFEST.sha256; Push-Location domain2; & $sha -c --quiet MANIFEST.sha256; Pop-Location
```

```powershell
# 공통 뒷부분
Set-Content .gitignore ".autorag/`nnode_modules/`n.env`n*.log`nrecordings/"
npm init -y; npm install --offline --allow-remote=all @autorag/librarian@2.16.1 @nomadamas/minsync-native@0.7.6
git add .; git status --short | Select-String "prep/|jikji_agent_map|\.autorag|node_modules"      # 아무것도 나오지 않아야 함
git commit -m "Add pre-prepared data, evaluation set, and planning docs"; git push
```

- 환불방패의 `eval/`과 증거함의 `domain2/`에는 열지 않은 평가 자료가 들어 있습니다. 첫 커밋에 넣되 마지막 한 번 실행 전에는 열지 않습니다.
- 환불방패의 `raw/`·`notes/`·변환 도구, 증거함의 `prep/`은 넣지 않습니다.

④ "AutoRAG 그대로" 줄은 첫 커밋 직후 별도 터미널에서 백그라운드로 시작합니다(12/9 연습에서 28문항 약 70분, 14문항 약 23분). 질문 문구를 먼저 커밋합니다.

## 5. 시간 기준 (13:00~17:40, 잠정)

| 시각 | 기준 |
| --- | --- |
| 12:10~13:00 | 데몬, 색인 확인, 모델 연결(안 했으면). 오프닝에서 질문: Lite 검색만으로 AutoRAG Agent 가산점이 인정되는가 |
| 13:00 | 저장소 생성, 첫 커밋, 설치(③). 이어서 "AutoRAG 그대로" 백그라운드 시작(④) |
| 13:15 | 데모 사건 하나를 처음부터 끝까지: 상황 구조화 → 검색 → 판 짝짓기 → 판별 → 인용 대조 → 코드 정산 → 화면. 증거함이면 쟁점 3 하나를 사건 입력 → 게이트웨이 → 검색 → 원문 블록 → 판별 → 원문 대조 → 정리표까지 |
| 14:00 | 화면에서 사건 하나가 도는 상태 유지(순회 심사). 두 번째 장면(개정 전후 계약)과 **구간표 나란히 보기**(두 판의 구간 행, 내 행과 다음 경계일 강조) |
| 14:40 | **AutoRAG Agent 교차 검증 카드**("함께 확인할 조항", 원문 대조 통과분만)와 호출 기록 패널. 자유 후속 질문 입력란도 같은 패널 |
| 15:20 | 개발 문항 실행, 세 줄 결과 표. 표가 나와 있으면 **약관·업체 답장 원문 대조** 탭을 시작(아니면 README "다음 단계"로) |
| 16:00 | 새 기능을 시작하지 않음. 홀드아웃 1회, README(해결할 문제, 사용 모델, 실행 방법, AutoRAG Agent 사용 위치) |
| 16:40 | 녹화 시작(늦어도). 3분 이하, 호출 장면 둘 포함 |
| 17:10 | YouTube 업로드(일부 공개), 저장소 공개와 마지막 커밋 확인(PREP_NOTES 9-5) |
| 17:25 | 구글 폼 제출. 한 번만 낼 수 있으므로 링크 셋을 열어 본 뒤 제출 |
| 17:40 이후 | 커밋하지 않음. 결선에 들면 18:20까지 3분 발표 자료(Discord 발표자료 채널) |

구현 단계의 상세는 환불방패가 REFUND_SHIELD_OVERVIEW 4번과 7번, 증거함이 IDEA_OVERVIEW 4-2와 PREP_NOTES 8-3입니다. 그 문서의 단계 순서와 이 문서가 다르면 이 문서를 따릅니다(에이전트 호출을 1단계로, 평가 줄 축소).

## 6. Claude에게 구현을 맡길 때 알려 줄 것

1. 고른 안 (환불방패 / 증거함 기존 / 증거함 확장)
2. 키를 넣어 둔 환경 변수 이름과 키 메일의 접속 주소 (키 값은 대화에 붙이지 않음)
3. 저장소 이름
4. 오프닝에서 들은 답(가산점 인정 범위)과 새 공지
