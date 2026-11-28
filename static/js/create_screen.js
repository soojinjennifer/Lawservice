// create_screen.js — 문서 생성 화면 (3단계: 입력 → 미리보기 → 수정·저장)
// 실제 /api/generate, /api/revise, /api/download_docx 백엔드 연동

// ── XSS-safe 하이라이트 헬퍼 (FR-24 내편 전략 제안 수정 강조) ──
// dangerouslySetInnerHTML 사용 전 반드시 escapeHtml()로 사용자/AI 텍스트를 escape한다.
function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// 원본/수정본을 줄 단위로 비교해 변경된 줄만 .draft-highlight 로 감싼다.
function buildHighlightedDraft(oldText, newText) {
  const oldLines = (oldText || "").split("\n");
  const newLines = (newText || "").split("\n");
  return newLines.map((line, i) => {
    const escaped = escapeHtml(line);
    if (oldLines[i] !== line) {
      return `<span class="draft-highlight">${escaped}</span>`;
    }
    return escaped;
  }).join("\n");
}

// ── RiskResultChatMsg — 채팅 패널 내 위험문장 검사 결과 렌더러 ──
function RiskResultChatMsg({ warnings, msgIndex, onApply, onDismiss }) {
  const visible = warnings.filter(w => !w.dismissed);
  return (
    <div style={{
      background: "var(--color-status-warning-bg, #FFF7ED)",
      border: "1px solid var(--color-status-warning-fg, #D97706)",
      borderRadius: 12,
      padding: "14px 16px",
      fontSize: 13,
    }}>
      <div style={{ fontWeight: 700, color: "var(--color-status-warning-fg, #D97706)", marginBottom: 12, display: "flex", alignItems: "center", gap: 6 }}>
        <Icon name="shield" size={14} color="var(--color-status-warning-fg, #D97706)" />
        위험 문장 검사 결과 · {visible.length}건 발견
      </div>
      {warnings.map((w, wi) => {
        if (w.dismissed) return null;
        return (
          <div key={wi} style={{
            background: "#fff",
            border: "1px solid rgba(217,119,6,0.20)",
            borderRadius: 8,
            padding: "10px 12px",
            marginBottom: wi < warnings.length - 1 ? 8 : 0,
          }}>
            <div style={{ fontWeight: 600, marginBottom: 4, color: "var(--color-neutral-fg-1)" }}>
              "{w.original}"
            </div>
            <div style={{ color: "#D97706", fontSize: 12, marginBottom: 4 }}>사유: {w.reason}</div>
            <div style={{ color: "var(--brand-rest)", fontSize: 12, marginBottom: w.applied ? 0 : 10 }}>
              제안: {w.suggestion}
            </div>
            {w.applied ? (
              <div style={{ fontSize: 12, color: "var(--color-status-success-fg)", fontWeight: 600 }}>
                ✓ 수정 적용됨
              </div>
            ) : (
              <div style={{ display: "flex", gap: 6 }}>
                <button className="btn btn-primary btn-sm" onClick={() => onApply(msgIndex, wi)}>
                  제안대로 수정
                </button>
                <button className="btn btn-subtle btn-sm" onClick={() => onDismiss(msgIndex, wi)}>
                  그대로 두기
                </button>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

// ── 문서 종류별 타임라인 샘플 (입력 힌트용) ─────────────────────
const SAMPLE_TIMELINE = {
  notice:   [{ date: "2025-11-15", event: "물품 납품 계약 체결" },
             { date: "2025-11-28", event: "물품 납품 완료" },
             { date: "2025-12-15", event: "약정 지급기일 경과, 미입금" }],
  brief:    [{ date: "2025-09-12", event: "매매계약 체결" },
             { date: "2026-01-20", event: "잔금 미지급" }],
  appeal:   [{ date: "2025-06-10", event: "1심 변론 종결" },
             { date: "2025-08-22", event: "1심 판결 선고 (청구 기각)" }],
  contract: [],
};

// ── 임시 저장 스토리지 키 ────────────────────────────────────
const DRAFT_STORAGE_KEY = "law_form_draft";

function loadDraft() {
  try { return JSON.parse(sessionStorage.getItem(DRAFT_STORAGE_KEY)) || null; }
  catch { return null; }
}

// ── STEP 1: 정보 입력 폼 ──────────────────────────────────────
function StepInput({ docType, setDocType, onSubmit, evidenceFiles = [], onEvidenceUpload, onEvidenceRemove }) {
  const saved = loadDraft();

  const [senderName,    setSenderName]    = React.useState(saved?.senderName    ?? "");
  const [senderAddr,    setSenderAddr]    = React.useState(saved?.senderAddr    ?? "");
  const [senderPhone,   setSenderPhone]   = React.useState(saved?.senderPhone   ?? "");
  const [receiverName,  setReceiverName]  = React.useState(saved?.receiverName  ?? "");
  const [receiverAddr,  setReceiverAddr]  = React.useState(saved?.receiverAddr  ?? "");
  const [receiverPhone, setReceiverPhone] = React.useState(saved?.receiverPhone ?? "");
  const [court,         setCourt]         = React.useState(saved?.court         ?? "");
  const [caseNum,       setCaseNum]       = React.useState(saved?.caseNum       ?? "");
  const [caseName,      setCaseName]      = React.useState(saved?.caseName      ?? "");
  const [timeline,      setTimeline]      = React.useState(
    saved?.timeline ?? SAMPLE_TIMELINE[docType] ?? []
  );
  const [facts,         setFacts]         = React.useState(saved?.facts   ?? "");
  const [request,       setRequest]       = React.useState(saved?.request ?? "");
  const [error,         setError]         = React.useState("");
  const [rebuttalDraft, setRebuttalDraft] = React.useState("");

  // 저장된 데이터가 있으면 docType도 복원
  React.useEffect(() => {
    if (saved?.docType && saved.docType !== docType) {
      setDocType(saved.docType);
    }
  }, []);

  // docType이 바뀌었을 때: 저장된 타임라인이 같은 docType이면 유지, 아니면 샘플로 교체
  const prevDocTypeRef = React.useRef(docType);
  React.useEffect(() => {
    if (prevDocTypeRef.current === docType) return;
    prevDocTypeRef.current = docType;
    const cur = loadDraft();
    if (cur?.docType === docType && cur?.timeline) {
      setTimeline(cur.timeline);
    } else {
      setTimeline(SAMPLE_TIMELINE[docType] || []);
    }
  }, [docType]);

  const addRow    = () => setTimeline(tl => [...tl, { date: "", event: "" }]);
  const removeRow = (i) => setTimeline(tl => tl.filter((_, idx) => idx !== i));
  const updateRow = (i, field, val) =>
    setTimeline(tl => tl.map((r, idx) => idx === i ? { ...r, [field]: val } : r));

  // 임시 저장 핸들러 — Toast 컴포넌트로 알림 (evidenceFiles는 prop에서 수신)
  const handleTempSave = () => {
    const data = {
      docType, senderName, senderAddr, senderPhone,
      receiverName, receiverAddr, receiverPhone,
      court, caseNum, caseName, timeline, facts, request,
      evidenceFiles: evidenceFiles.filter(f => f.status === "done"),
      savedAt: new Date().toISOString(),
    };
    sessionStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(data));
    if (window.ToastManager) {
      window.ToastManager.show({
        type: "success",
        message: "입력 내용이 임시 저장되었습니다. (브라우저 닫기 전까지 유지)",
        duration: 2500,
      });
    }
  };

  const handleSubmit = () => {
    if (!facts.trim()) {
      setError("사건 경위·핵심 내용은 필수입니다.");
      return;
    }
    setError("");
    const sender   = [senderName, senderAddr, senderPhone].filter(Boolean).join(" / ");
    const receiver = [receiverName, receiverAddr, receiverPhone].filter(Boolean).join(" / ");
    const caseInfo = [court, caseNum, caseName].filter(Boolean).join(" ");
    // 업로드 완료된 증거만 목록에 포함 (서버가 문서 하단 「입 증 방 법」에 사용)
    const evidence_list = evidenceFiles
      .filter(f => f.status === "done")
      .map((item, index) => ({
        evidenceNo: item.evidenceNo || "",
        savedFilename: item.savedFilename || "",
        originalName: item.originalName || "",
        date: item.date || "",
        summary: item.summary || "",
        fileType: item.fileType || "",
        downloadUrl: item.downloadUrl || "",   // 미리보기 우측 패널 다운로드용
        seq: index + 1,
      }));
    onSubmit({
      docType, sender, receiver, caseInfo,
      timelineEvents: timeline.filter(r => r.date || r.event).map(r => ({ time: r.date, content: r.event })),
      facts, request,
      evidence_list,
    });
  };

  const needsCase = docType === "brief" || docType === "appeal";
  const meta = DocTypeMeta(docType);

  return (
    <div className="create-pane-form">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", marginBottom: 24 }}>
        <div>
          <h2 className="section-title">문서 정보 입력</h2>
          <p className="muted" style={{ fontSize: 13, margin: "6px 0 0" }}>
            아래 항목을 채우면 AI가 형식에 맞춰 초안을 만들어 드립니다.
            필수 항목은 <span style={{ color: "var(--color-status-danger-fg)" }}>*</span>로 표시되어 있어요.
          </p>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          {loadDraft() && (
            <span style={{ fontSize: 12, color: "var(--color-neutral-fg-3)", display: "flex", alignItems: "center", gap: 4 }}>
              <Icon name="clock" size={13} color="var(--color-neutral-fg-3)" /> 임시 저장 복원됨
            </span>
          )}
          <Btn variant="ghost" size="sm" icon="save" onClick={handleTempSave}>임시 저장</Btn>
        </div>
      </div>

      {/* ① 문서 종류 */}
      <section style={{ marginBottom: 32 }}>
        <div className="field-label" style={{ fontSize: 14, marginBottom: 12 }}>
          ① 어떤 문서를 만들까요? <span className="req">*</span>
        </div>
        <DocTypePicker value={docType} onChange={setDocType} withPrice={true} />
      </section>

      <hr className="divider" style={{ margin: "0 0 24px" }} />

      {/* ② 발신인 / ③ 수신인 */}
      <section style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 32, marginBottom: 32 }}>
        <div>
          <h3 style={{ fontSize: 14, fontWeight: 700, margin: "0 0 12px", display: "flex", alignItems: "center", gap: 8 }}>
            <span style={{ width: 24, height: 24, borderRadius: 6, background: "var(--brand-light)", color: "var(--brand-rest)", display: "inline-flex", alignItems: "center", justifyContent: "center", fontSize: 12, fontWeight: 700 }}>②</span>
            발신인 정보 <span className="req">*</span>
          </h3>
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <TextInput label="성명 / 법인명" placeholder="홍길동 / (주)○○○" value={senderName} onChange={e => setSenderName(e.target.value)} />
            <TextInput label="주소" placeholder="서울특별시 ○○구 ○○로 ○○" value={senderAddr} onChange={e => setSenderAddr(e.target.value)} />
            <TextInput label="연락처" placeholder="010-0000-0000" value={senderPhone} onChange={e => setSenderPhone(e.target.value)} />
          </div>
        </div>
        <div>
          <h3 style={{ fontSize: 14, fontWeight: 700, margin: "0 0 12px", display: "flex", alignItems: "center", gap: 8 }}>
            <span style={{ width: 24, height: 24, borderRadius: 6, background: "var(--brand-light)", color: "var(--brand-rest)", display: "inline-flex", alignItems: "center", justifyContent: "center", fontSize: 12, fontWeight: 700 }}>③</span>
            수신인 정보 <span className="req">*</span>
          </h3>
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <TextInput label="성명 / 법인명" placeholder="(주)○○○ 대표이사 ○○○" value={receiverName} onChange={e => setReceiverName(e.target.value)} />
            <TextInput label="주소" placeholder="서울특별시 ○○구 ○○로 ○○" value={receiverAddr} onChange={e => setReceiverAddr(e.target.value)} />
            <TextInput label="연락처 (선택)" placeholder="02-0000-0000" value={receiverPhone} onChange={e => setReceiverPhone(e.target.value)} />
          </div>
        </div>
      </section>

      {/* ④ 사건 표시 (소견서/준비서면/항소이유서) */}
      {needsCase && (
        <section style={{ marginBottom: 32 }}>
          <h3 style={{ fontSize: 14, fontWeight: 700, margin: "0 0 12px", display: "flex", alignItems: "center", gap: 8 }}>
            <span style={{ width: 24, height: 24, borderRadius: 6, background: "var(--brand-light)", color: "var(--brand-rest)", display: "inline-flex", alignItems: "center", justifyContent: "center", fontSize: 12, fontWeight: 700 }}>④</span>
            사건 표시
          </h3>
          <div className="field-row" style={{ gridTemplateColumns: "1fr 1fr 1fr" }}>
            <TextInput label="법원" placeholder="서울중앙지방법원" value={court} onChange={e => setCourt(e.target.value)} />
            <TextInput label="사건번호" placeholder="2025가합12345" value={caseNum} onChange={e => setCaseNum(e.target.value)} />
            <TextInput label="사건명" placeholder="손해배상 청구의 소" value={caseName} onChange={e => setCaseName(e.target.value)} />
          </div>
        </section>
      )}

      {/* 시간순 사건 경위 */}
      <section style={{ marginBottom: 32 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
          <h3 style={{ fontSize: 14, fontWeight: 700, margin: 0, display: "flex", alignItems: "center", gap: 8 }}>
            <span style={{ width: 24, height: 24, borderRadius: 6, background: "var(--brand-light)", color: "var(--brand-rest)", display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
              <Icon name="timeline" size={14} />
            </span>
            시간순 사건 경위
          </h3>
          <span className="muted" style={{ fontSize: 12 }}>AI가 사실관계 섹션에 시간 순서대로 통합하여 서술합니다.</span>
        </div>
        <div className="timeline-rows">
          <div className="timeline-row" style={{ fontSize: 11, fontWeight: 600, color: "var(--color-neutral-fg-3)" }}>
            <div>날짜</div><div>사건 내용</div><div />
          </div>
          {timeline.map((row, i) => (
            <div key={i} className="timeline-row">
              <DatePickerInput value={row.date} onChange={val => updateRow(i, "date", val)} />
              <TextInput placeholder="사건 내용" value={row.event} onChange={e => updateRow(i, "event", e.target.value)} />
              <Btn variant="icon" icon="trash" aria-label="삭제" onClick={() => removeRow(i)} />
            </div>
          ))}
          <button className="btn btn-outline btn-sm" style={{ alignSelf: "flex-start", marginTop: 4 }} onClick={addRow}>
            <Icon name="plus" size={14} color="currentColor" /> 행 추가
          </button>
        </div>
      </section>

      {/* 증거 자료 업로드 (FR-17) — 폼 인라인 배치 (EvidenceUploader 공통 컴포넌트 재사용) */}
      <section style={{ marginBottom: 32 }}>
        <h3 style={{ fontSize: 14, fontWeight: 700, margin: "0 0 12px", display: "flex", alignItems: "center", gap: 8 }}>
          <span style={{ width: 24, height: 24, borderRadius: 6, background: "var(--brand-light)", color: "var(--brand-rest)", display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
            <Icon name="attachment" size={14} />
          </span>
          증거 자료
        </h3>
        <p className="muted" style={{ fontSize: 12, margin: "0 0 12px" }}>
          이미지·PDF를 올리면 AI가 날짜를 추출하고 문서 하단 「입 증 방 법」에 정리합니다.
        </p>
        <EvidenceUploader
          mode="input"
          files={evidenceFiles}
          onUpload={onEvidenceUpload}
          onRemove={onEvidenceRemove}
          aiExtract={true}
          multiple={true}
        />
      </section>

      {/* 상대방 문서 분석 (FR-18, 19) — 반박문 전용 */}
      {docType === "rebuttal" && (
        <section style={{ marginBottom: 32 }}>
          <h3 style={{ fontSize: 14, fontWeight: 700, margin: "0 0 4px", display: "flex", alignItems: "center", gap: 8 }}>
            <span style={{ width: 24, height: 24, borderRadius: 6, background: "var(--brand-light)", color: "var(--brand-rest)", display: "inline-flex", alignItems: "center", justifyContent: "center", fontSize: 12, fontWeight: 700 }}>
              <Icon name="sparkle" size={14} />
            </span>
            상대방 문서 분석 · 반박 생성
          </h3>
          <p className="muted" style={{ fontSize: 12, margin: "0 0 12px" }}>
            상대방 문서를 업로드하면 AI가 주장을 추출하고 반박 초안을 자동 생성합니다.
          </p>
          <OpponentDocAnalysis onRebuttalChange={setRebuttalDraft} />
        </section>
      )}

      {/* ⑤ 사건 경위 / ⑥ 요구사항 */}
      <section style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 32, marginBottom: 32 }}>
        <Textarea
          label="사건 경위·핵심 내용"
          required
          rows={6}
          value={facts}
          onChange={e => setFacts(e.target.value)}
          placeholder="사건의 경위, 계약 내용, 상대방의 위반 행위 등을 자세히 입력해 주세요."
          helperText="AI가 본문 서술에 활용합니다. 자세할수록 좋아요."
          state={error && !facts.trim() ? "error" : "default"}
          errorText={error && !facts.trim() ? error : ""}
        />
        <Textarea
          label="요구사항 · 주장하려는 결론"
          rows={6}
          value={request}
          onChange={e => setRequest(e.target.value)}
          placeholder="상대방에게 요구할 사항, 기한, 미이행 시 조치 등을 명확히 입력해 주세요."
          helperText="상대방에게 요구할 사항·기한을 명확히 입력해 주세요."
        />
      </section>

      {error && facts.trim() && (
        <Alert type="error" style={{ marginBottom: 16 }}>{error}</Alert>
      )}

      <div className="create-bottom-bar">
        <Btn variant="secondary" size="lg" icon="save" onClick={handleTempSave}>임시 저장</Btn>
        <Btn variant="primary" size="lg" onClick={handleSubmit}>+ 초안 만들기</Btn>
      </div>
    </div>
  );
}

// ── StrategyModal — 내편 전략 제안 (FR-24) ───────────────────
// AppModal.open 의 body 로 직접 렌더링되며, 닫기/확정은 props 콜백으로 처리한다.
function StrategyModal({ draftText, docType, onConfirm, onClose }) {
  const [status, setStatus] = React.useState("loading"); // loading | ready | error
  const [strategies, setStrategies] = React.useState([]);
  const [selected, setSelected] = React.useState(null); // 0 | 1 | 'custom'
  const [customInput, setCustomInput] = React.useState("");
  const [showCustomInput, setShowCustomInput] = React.useState(false);

  React.useEffect(() => {
    window.LawAPI.suggestStrategies(draftText)
      .then(s => { setStrategies(s || []); setStatus("ready"); })
      .catch(() => setStatus("error"));
  }, []);

  const handleConfirm = () => {
    let strategyText = "";
    if (selected === 0 || selected === 1) {
      strategyText = `[${strategies[selected].title}] ${strategies[selected].description}`;
    } else if (selected === "custom") {
      strategyText = customInput.trim();
    }
    if (!strategyText) return;
    onConfirm(strategyText);
  };

  const canConfirm = selected !== null && (selected !== "custom" || customInput.trim().length > 0);

  return (
    <div className="strategy-modal-body">
      {status === "loading" && (
        <div style={{ textAlign: "center", padding: "32px 0" }}>
          <div className="spinner" style={{ width: 36, height: 36, margin: "0 auto 12px" }} />
          <div className="strategy-modal-subtitle">설득력 강화 전략을 분석하는 중...</div>
        </div>
      )}
      {status === "error" && (
        <div className="strategy-modal-subtitle" style={{ textAlign: "center", padding: "24px 0" }}>
          전략을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.
        </div>
      )}
      {status === "ready" && (
        <React.Fragment>
          <div className="strategy-modal-subtitle">초안의 설득력을 높일 전략을 하나 선택하세요.</div>
          <div className="strategy-radio-list">
            {strategies.map((s, i) => (
              <label key={i} className={`radio-card${selected === i ? " selected" : ""}`} onClick={() => setSelected(i)}>
                <input type="radio" name="strategy" checked={selected === i} onChange={() => setSelected(i)} />
                <div className="radio-card-text">
                  <span className="radio-card-title">{s.title}</span>
                  <span className="radio-card-desc">{s.description}</span>
                </div>
              </label>
            ))}
          </div>
          {!showCustomInput ? (
            <button
              className="btn btn-subtle strategy-custom-btn"
              onClick={() => { setShowCustomInput(true); setSelected("custom"); }}
            >
              <Icon name="add" size={14} /> 나의 전략을 추가하여
            </button>
          ) : (
            <label className={`radio-card strategy-custom-btn${selected === "custom" ? " selected" : ""}`} onClick={() => setSelected("custom")}>
              <input type="radio" name="strategy" checked={selected === "custom"} onChange={() => setSelected("custom")} />
              <div className="radio-card-text" style={{ width: "100%" }}>
                <span className="radio-card-title">나의 전략</span>
                <textarea
                  className="strategy-custom-input"
                  rows={3}
                  placeholder="직접 전략 방향을 입력해 주세요. (예: 증거 중심으로 사실관계를 더 구체적으로)"
                  value={customInput}
                  onChange={e => { setCustomInput(e.target.value); setSelected("custom"); }}
                  onClick={e => e.stopPropagation()}
                  style={{ resize: "vertical", marginTop: 6, padding: "8px 10px", borderRadius: 6, border: "1px solid var(--color-neutral-stroke-1)", fontSize: 13, width: "100%", boxSizing: "border-box" }}
                />
              </div>
            </label>
          )}
          <div className="strategy-modal-actions">
            <button className="btn btn-subtle" onClick={onClose}>취소</button>
            <button className="btn btn-primary" onClick={handleConfirm} disabled={!canConfirm}>
              수정하기 <Icon name="chevronR" size={14} color="#fff" />
            </button>
          </div>
        </React.Fragment>
      )}
    </div>
  );
}

// ── STEP 2: 초안 미리보기 ─────────────────────────────────────
function StepPreview({ docType, draftText, generating, genError, onBack, onNext, onRegenerate, onDownload, onStrategyRevise, evidenceList = [],
  chatMessages = [], sendRevision, chatLoading = false, chatRiskChecking = false,
  handleRiskCheck, handleApplySuggestion, handleDismissWarning, quickSuggestions = [] }) {
  const onStrategyPropose = () => {
    window.AppModal.open({
      title: "내편 전략 제안",
      size: "md",
      body: React.createElement(StrategyModal, {
        draftText,
        docType,
        onClose: () => window.AppModal.close(),
        onConfirm: (strategyText) => {
          window.AppModal.close();
          onStrategyRevise(strategyText);
        },
      }),
    });
  };

  const meta = DocTypeMeta(docType);

  return (
    <div className="create-pane-preview" style={{ minHeight: 720 }}>
      <div style={{ marginBottom: 20 }}>
        <h2 className="section-title">초안 미리보기</h2>
        <p className="muted" style={{ fontSize: 13, margin: "6px 0 0" }}>
          <Icon name="document" size={14} color="var(--color-neutral-fg-3)" /> {meta.name} · 제목은 맑은 고딕(굵게), 본문은 바탕체로 출력됩니다.
        </p>
      </div>

      {generating ? (
        <div className="card" style={{ minHeight: 600, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 20, padding: 40 }}>
          <div className="spinner" style={{ width: 36, height: 36 }} />
          <div style={{ textAlign: "center" }}>
            <div style={{ fontSize: 15, fontWeight: 600, marginBottom: 6 }}>초안을 작성하고 있어요</div>
            <div className="muted" style={{ fontSize: 13 }}>형식에 맞춰 사건 경위를 정리하는 중입니다 · 약 30초</div>
          </div>
          <div style={{ width: 360, display: "flex", flexDirection: "column", gap: 10, marginTop: 12 }}>
            <div className="skel-bar" style={{ width: "60%" }} />
            <div className="skel-bar" />
            <div className="skel-bar" style={{ width: "85%" }} />
            <div className="skel-bar" style={{ width: "92%" }} />
          </div>
        </div>
      ) : genError ? (
        <div style={{ padding: 40, textAlign: "center" }}>
          <div style={{ maxWidth: 500, margin: "0 auto 20px" }}>
            <Alert type="error">{genError}</Alert>
          </div>
          <Btn variant="primary" onClick={onBack} icon="chevronL">입력 화면으로 돌아가기</Btn>
        </div>
      ) : (
        <React.Fragment>
          {/* 상단 2단: 좌 문서 본문 + 우 AI 채팅(비활성) — Figma 56:8418 */}
          <div className="create-edit-layout">
            <section className="create-doc-col">
              <div className="doc-preview">
                <pre style={{ whiteSpace: "pre-wrap", wordBreak: "break-word", fontFamily: "inherit", margin: 0, fontSize: 14, lineHeight: 1.9 }}>
                  {draftText}
                </pre>
                <div className="doc-footer-note" style={{ marginTop: 32 }}>
                  ※ 본 문서는 AI(Claude)가 사용자의 입력을 기반으로 자동 생성한 <b>참고용 초안</b>입니다.
                  법적 효력이나 정확성을 보장하지 않으며, 실제 발송·제출 전 변호사 검토를 권고합니다.
                </div>
              </div>
            </section>

            {/* 우측 AI 어시스턴트 — 보이되 '다음' 전까지 비활성 */}
            <div className="create-chat-col is-disabled" aria-disabled="true">
              <div className="chat-panel">
                <div className="chat-header">
                  <div className="chat-title">
                    <span className="chat-sparkle"><Icon name="sparkle" size={14} color="#fff" filled /></span>
                    AI 어시스턴트
                  </div>
                </div>
                <div className="chat-body">
                  <div className="chat-msg chat-msg-ai">
                    <span className="chat-msg-avatar"><Icon name="sparkle" size={12} color="#fff" filled /></span>
                    <div className="chat-bubble" style={{ whiteSpace: "pre-wrap" }}>
                      초안이 완성되었어요. 다음 단계로 넘어가면 자연어로 자유롭게 수정 요청을 보낼 수 있어요.
                    </div>
                  </div>
                </div>
                <div className="chat-composer">
                  <div className="chat-quick">
                    <button className="btn btn-sm" disabled>
                      <Icon name="sparkle" size={12} color="var(--brand-rest, #2D4DAA)" filled />
                      내편 전략 제안
                    </button>
                  </div>
                  <div className="chat-composer-box">
                    <textarea rows={2} placeholder="다음 단계에서 수정 요청을 입력할 수 있어요" disabled />
                    <div className="chat-composer-actions">
                      <button className="icon-btn chat-composer-iconbtn" disabled title="파일 첨부" aria-label="파일 첨부">
                        <Icon name="upload" size={16} color="var(--color-neutral-fg-3)" />
                      </button>
                      <button className="icon-btn chat-composer-iconbtn" disabled title="채팅창 늘리기" aria-label="채팅창 늘리기">
                        <Icon name="chevronD" size={16} color="var(--color-neutral-fg-3)" />
                      </button>
                      <span className="chat-composer-spacer" />
                      <button className="btn btn-primary btn-sm chat-composer-send" disabled>
                        <Icon name="arrowUp" size={16} color="#fff" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
              <div className="chat-disabled-overlay">
                <span className="chat-sparkle"><Icon name="sparkle" size={14} color="#fff" filled /></span>
                <div className="chat-disabled-title">AI 수정은 다음 단계에서</div>
                <div className="chat-disabled-desc">
                  미리보기를 확인한 뒤 <b>다음 (수정·저장)</b>을 누르면<br />AI 어시스턴트로 문서를 자유롭게 다듬을 수 있어요.
                </div>
              </div>
            </div>
          </div>

          {/* 전폭 증거 자료 행 — EvidenceUploader preview 모드 재사용 (FR-17) */}
          <div className="create-evidence-row">
            <h3 className="section-title" style={{ fontSize: 15, marginBottom: 12 }}>
              <Icon name="document" size={14} color="var(--color-neutral-fg-3)" /> 첨부한 증거 자료
            </h3>
            <EvidenceUploader mode="preview" evidenceList={evidenceList} aiExtract showDownloadButton={false} />
          </div>

          {/* 전폭 하단 버튼 행 */}
          <div className="create-bottom-actions">
            <button className="btn btn-subtle" onClick={onBack}>
              <Icon name="chevronL" size={14} /> 이전 (정보 수정)
            </button>
            <div className="create-bottom-actions-right">
              <div className="tooltip-wrap">
                <div className="tooltip-bubble">생성된 초안을 더욱 설득력있도록<br />AI 가 전략을 제안합니다.</div>
                <button className="btn btn-secondary" onClick={onStrategyPropose} disabled={generating}>
                  <Icon name="sparkle" size={14} /> 내편 전략 제안
                </button>
              </div>
              <button className="btn btn-secondary" onClick={onRegenerate} disabled={generating}>
                <Icon name="refresh" size={14} /> 다시 생성
              </button>
              <button className="btn btn-secondary" onClick={onDownload}>
                <Icon name="download" size={14} /> .docx 받기
              </button>
              <button className="btn btn-primary" onClick={onNext}>
                다음 (수정·저장) <Icon name="chevronR" size={14} color="#fff" />
              </button>
            </div>
          </div>

        </React.Fragment>
      )}
    </div>
  );
}

// ── STEP 3: 대화형 수정 및 저장 ──────────────────────────────
function StepEdit({ docType, draftText, setDraftText, onRevised, onBack, onDownload, onRegenerate, pendingRevision, onPendingRevisionHandled, evidenceList = [] }) {
  // 내편 전략 제안 모달 (Step 3 — 전략 선택 후 바로 sendRevision 호출)
  const onStrategyPropose = (sendRevisionFn) => {
    window.AppModal.open({
      title: "내편 전략 제안",
      size: "md",
      body: React.createElement(StrategyModal, {
        draftText,
        docType,
        onClose: () => window.AppModal.close(),
        onConfirm: (strategyText) => {
          window.AppModal.close();
          sendRevisionFn(strategyText);
        },
      }),
    });
  };
  const [messages, setMessages] = React.useState([
    { role: "ai", text: "초안이 완성되었어요. 자연어로 자유롭게 수정 요청을 보내주세요.\n내용을 더 강하게/부드럽게 바꾸거나, 특정 문구를 추가/삭제할 수 있어요." }
  ]);
  const [input, setInput] = React.useState("");
  const [loading, setLoading] = React.useState(false);
  const [riskChecking, setRiskChecking] = React.useState(false);
  const [chatExpanded, setChatExpanded] = React.useState(false);
  const [attachedFile, setAttachedFile] = React.useState(null); // 채팅 첨부 파일 (UI 표시용)
  const fileInputRef = React.useRef(null);
  const [currentDraft, setCurrentDraft] = React.useState(draftText);
  // 수정으로 변경된 줄을 강조한 HTML (없으면 plain text 렌더) — FR-24
  const [highlightedDraft, setHighlightedDraft] = React.useState("");
  // 부모 draftText가 나중에 바뀌면(마이페이지 "이어서 수정"의 DB 복원 등) 편집 본문도 따라간다.
  // 수정 직후에는 두 값이 같으므로 변경 강조 표시는 유지된다.
  React.useEffect(() => {
    if (draftText !== currentDraft) {
      setCurrentDraft(draftText);
      setHighlightedDraft("");
    }
  }, [draftText]);
  const chatBodyRef = React.useRef(null);
  const meta = DocTypeMeta(docType);

  const QUICK_SUGGESTIONS = ["더 강한 어조로", "더 정중한 표현으로", "법조항 인용 추가", "단락 요약"];

  const scrollToBottom = () => {
    if (chatBodyRef.current) chatBodyRef.current.scrollTop = chatBodyRef.current.scrollHeight;
  };
  React.useEffect(scrollToBottom, [messages]);

  // 실제 문서 수정 실행 (게이트 통과 후 공통 경로). isPaid=true 이면 무료 횟수 차감/안내 생략.
  // BUGFIX(버그2): 결제 onSuccess 에서 이 함수를 직접 호출해 모달을 다시 열지 않고 바로 수정을 수행한다.
  const applyRevision = async (userMsg, isPaid) => {
    setInput("");
    setMessages(m => [...m, { role: "user", text: userMsg }]);
    setLoading(true);
    try {
      const revised = await window.LawAPI.revise({ draft: currentDraft, revisionRequest: userMsg, docType });
      setHighlightedDraft(buildHighlightedDraft(currentDraft, revised));
      setCurrentDraft(revised);
      setDraftText(revised);
      if (onRevised) onRevised(revised);

      if (isPaid) {
        setMessages(m => [...m, {
          role: "ai",
          text: "수정이 완료되었습니다. 왼쪽 미리보기에서 확인해 주세요.",
        }]);
      } else {
        const { data: c } = await AuthStore.getCredits().catch(() => ({ data: null }));
        const remaining = c ? c.trial_revision_remaining - 1 : 0;
        AuthStore.deductTrialRevision().catch(() => {});
        if (remaining <= 0) {
          setMessages(m => [...m, {
            role: "ai",
            text: "수정이 완료되었습니다. 왼쪽 미리보기에서 확인해 주세요.\n\n무료 수정 횟수(3회)를 모두 사용했습니다. 추가 수정은 문서를 구매해 주세요.",
          }]);
        } else {
          setMessages(m => [...m, {
            role: "ai",
            text: `수정이 완료되었습니다. 왼쪽 미리보기에서 확인해 주세요.\n(남은 무료 수정: ${remaining}회)`,
          }]);
        }
      }
    } catch (e) {
      setMessages(m => [...m, { role: "ai", text: `오류가 발생했습니다: ${e.message}` }]);
    }
    setLoading(false);
  };

  // 결제 모달을 열고, 결제 성공 시 accessCheck 를 재조회해 paid 를 확인한 뒤
  // 모달 없이 곧바로 수정을 재실행한다 (버그2: 결제 후 모달 반복 방지).
  const openPaymentForRevision = (pendingText) => {
    const DOC_PRICES = { notice: 9900, brief: 49000, rebuttal: 69000 };
    const price = DOC_PRICES[docType] || 9900;
    window.openPaymentFlow({
      docType: meta.name,
      price: price,
      priceLabel: price.toLocaleString() + "원",
      context: 'revision',
      onSuccess: async () => {
        if (!pendingText || !pendingText.trim()) return;
        // 새로 발급된 paid access 를 서버에서 재확인 (캐시된 상태 사용 금지).
        let isPaid = false;
        try {
          const access = await window.LawAPI.payment.accessCheck(docType);
          isPaid = access && access.accessType === "paid";
          console.log("[payment] 결제 후 accessCheck:", access && access.accessType);
        } catch (_) {}
        // 결제 직후이므로 게이트(openPaymentForRevision)를 다시 거치지 않고 직접 수정 실행.
        await applyRevision(pendingText.trim(), isPaid || true);
      },
    });
  };

  const sendRevision = async (text) => {
    if (!text.trim() || loading || riskChecking) return;

    // 베타 무료 기간(D-40a)에는 결제·무료 크레딧 게이트 없이 수정한다 (isPaid=true → 크레딧 차감 없음).
    if (window.isBetaFree()) {
      await applyRevision(text.trim(), true);
      return;
    }

    // 결제(구매)로 유료 권한을 보유한 경우 무료 수정 횟수 게이트를 건너뛴다 (FR-30).
    // accessType === "paid" 이면 결제 완료 상태이므로 trial 크레딧 소진과 무관하게 수정 허용.
    let hasPaidAccess = false;
    try {
      const access = await window.LawAPI.payment.accessCheck(docType);
      hasPaidAccess = access && access.accessType === "paid";
    } catch (_) {
      // 권한 조회 실패 시 paid 로 단정하지 않고 아래 trial 게이트로 진행
    }

    // 유료 권한 보유: 게이트 없이 바로 수정 (공통 경로 재사용)
    if (hasPaidAccess) {
      await applyRevision(text.trim(), true);
      return;
    }

    // 무료 체험 크레딧 (유료 권한이 없을 때만 조회/차감에 사용)
    let credits = null;
    if (!hasPaidAccess) {
      // 크레딧 조회 실패 시 보수적으로 차단
      try {
        const res = await AuthStore.getCredits();
        credits = res.data;
      } catch (_) {
        setMessages(m => [...m, { role: "ai", text: "크레딧 정보를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요." }]);
        return;
      }

      // 수정 횟수 소진 확인 (유료 권한이 없을 때만)
      if (!credits || credits.trial_revision_remaining <= 0) {
        setMessages(m => [...m, {
          role: "ai",
          text: "무료 수정 횟수(3회)를 모두 사용했습니다.\n계속 수정하려면 해당 문서를 구매해 주세요.",
        }]);
        // BUGFIX(버그2): 현재 수정 요청 텍스트를 결제 플로우로 넘겨, 결제 성공 시
        // onSuccess 에서 accessCheck 재조회 후 모달 없이 곧바로 이 수정을 실행한다.
        openPaymentForRevision(text.trim());
        return;
      }
    }

    // 무료 크레딧 보유 → 게이트 통과. 공통 수정 경로로 실행 (무료 차감 포함).
    await applyRevision(text.trim(), false);
  };

  // 내편 전략 제안(Step 2)에서 넘어온 수정 요청을 Step 3 진입 시 자동 실행 (FR-24)
  React.useEffect(() => {
    if (pendingRevision) {
      sendRevision(pendingRevision);
      if (onPendingRevisionHandled) onPendingRevisionHandled();
    }
  }, [pendingRevision]);

  const handleRiskCheck = () => {
    if (!currentDraft?.trim() || loading || riskChecking) return;
    setRiskChecking(true);
    // 실제 API 연동 시: POST /api/check_risk
    setTimeout(() => {
      const warnings = [
        { original: "즉각 법적 조치를 취할 것", reason: "위협적 표현으로 오해 소지", suggestion: "법적 절차를 검토할 예정입니다", applied: false, dismissed: false },
        { original: "귀사의 과실이 명백하므로", reason: "단정적 표현 — 법적 다툼 여지", suggestion: "귀사의 행위로 인해 손해가 발생하였으므로", applied: false, dismissed: false },
      ];
      setMessages(m => [...m, { role: "risk-result", warnings }]);
      setRiskChecking(false);
    }, 1000);
  };

  const handleApplySuggestion = (msgIndex, warnIndex) => {
    const w = messages[msgIndex].warnings[warnIndex];
    setCurrentDraft(d => {
      const next = d.replace(w.original, w.suggestion);
      setHighlightedDraft(buildHighlightedDraft(d, next));
      return next;
    });
    setDraftText(prev => prev.replace(w.original, w.suggestion));
    setMessages(msgs => msgs.map((m, mi) => {
      if (mi !== msgIndex) return m;
      return { ...m, warnings: m.warnings.map((w2, wi) => wi === warnIndex ? { ...w2, applied: true } : w2) };
    }));
  };

  const handleDismissWarning = (msgIndex, warnIndex) => {
    setMessages(msgs => msgs.map((m, mi) => {
      if (mi !== msgIndex) return m;
      return { ...m, warnings: m.warnings.map((w2, wi) => wi === warnIndex ? { ...w2, dismissed: true } : w2) };
    }));
  };

  // "완료": 확인 모달 → docx 다운로드 → "저장완료" 토스트 → 마이페이지
  const handleComplete = () => {
    if (!window.AppModal) return;
    window.AppModal.open({
      type: "confirm",
      size: "sm",
      title: "작성이 완료되었습니다",
      body: <p style={{ margin: 0, fontSize: 14, lineHeight: 1.6 }}>파일을 다운로드 하시겠습니까?</p>,
      actions: [
        { label: "취소", variant: "btn-secondary" },
        {
          label: "docx 다운로드",
          icon: "download",
          variant: "btn-primary",
          onClick: async () => {
            await onDownload();
            if (window.ToastManager) window.ToastManager.show({ type: "success", message: "저장완료" });
            window.location.hash = "/mydocs";
          },
        },
      ],
    });
  };

  return (
    <div className="create-pane-preview" style={{ minHeight: 720 }}>
      {/* 헤더 */}
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 20 }}>
        <h2 className="section-title">초안 다운로드</h2>
        <DocChip type={meta.name} icon={meta.icon} active />
      </div>

      {/* 상단 2단: 좌 문서 본문 + 우 AI 채팅(활성) — Figma 56:8418 */}
      <div className="create-edit-layout">
        <section className="create-doc-col">
          <div className="doc-preview">
            <div
              style={{ whiteSpace: "pre-wrap", wordBreak: "break-word", fontFamily: "inherit", margin: 0, fontSize: 14, lineHeight: 1.9 }}
              dangerouslySetInnerHTML={{ __html: highlightedDraft || escapeHtml(currentDraft) }}
            />
            <div className="doc-footer-note" style={{ marginTop: 32 }}>
              ※ 본 문서는 AI가 자동 생성한 참고용 초안입니다. 법적 효력이나 정확성을 보장하지 않습니다.
            </div>
          </div>
        </section>

        {/* 우측: AI 어시스턴트(채팅) — 활성 (기존 마크업·로직 그대로) */}
        <div className="create-chat-col">
          <div className="chat-panel">
            <div className="chat-header">
              <div className="chat-title">
                <span className="chat-sparkle"><Icon name="sparkle" size={14} color="#fff" filled /></span>
                AI 어시스턴트
              </div>
            </div>
            <div className="chat-body" ref={chatBodyRef}>
              {messages.map((msg, i) => {
                if (msg.role === "risk-result") {
                  return (
                    <div key={i} className="chat-msg chat-msg-ai">
                      <span className="chat-msg-avatar">
                        <Icon name="shield" size={12} color="#fff" />
                      </span>
                      <RiskResultChatMsg
                        warnings={msg.warnings}
                        msgIndex={i}
                        onApply={handleApplySuggestion}
                        onDismiss={handleDismissWarning}
                      />
                    </div>
                  );
                }
                return (
                  <div key={i} className={`chat-msg ${msg.role === "ai" ? "chat-msg-ai" : "chat-msg-user"}`}
                    style={msg.role === "user" ? { flexDirection: "row-reverse" } : {}}>
                    <span className="chat-msg-avatar">
                      {msg.role === "ai"
                        ? <Icon name="sparkle" size={12} color="#fff" filled />
                        : "나"}
                    </span>
                    <div className="chat-bubble" style={{ whiteSpace: "pre-wrap" }}>{msg.text}</div>
                  </div>
                );
              })}
              {(loading || riskChecking) && (
                <div className="chat-msg chat-msg-ai">
                  <span className="chat-msg-avatar"><Icon name="sparkle" size={12} color="#fff" filled /></span>
                  <div className="chat-bubble">
                    <div className="spinner" style={{ width: 20, height: 20 }} />
                  </div>
                </div>
              )}
            </div>
            <div className="chat-composer">
              <div className="chat-quick">
                {QUICK_SUGGESTIONS.map(s => (
                  <button key={s} className="btn btn-sm" onClick={() => sendRevision(s)} disabled={loading || riskChecking}>{s}</button>
                ))}
                <button
                  className="btn btn-sm"
                  onClick={handleRiskCheck}
                  disabled={loading || riskChecking}
                  style={{ color: "var(--color-status-warning-fg, #D97706)", borderColor: "var(--color-status-warning-fg, #D97706)" }}
                >
                  <Icon name="shield" size={12} color="var(--color-status-warning-fg, #D97706)" />
                  {riskChecking ? "검사 중..." : "위험문장 검사"}
                </button>
              </div>
              <div className="chat-composer-box">
                {attachedFile && (
                  <div className="chat-attach-chip">
                    <Icon name="upload" size={12} color="var(--brand-darker)" />
                    <span className="chat-attach-name">{attachedFile.name}</span>
                    <span
                      className="chat-attach-remove"
                      role="button"
                      aria-label="첨부 파일 삭제"
                      onClick={() => { setAttachedFile(null); if (fileInputRef.current) fileInputRef.current.value = ""; }}
                    >
                      <Icon name="dismiss" size={12} color="var(--brand-darker)" />
                    </span>
                  </div>
                )}
                <textarea
                  rows={chatExpanded ? 8 : 2}
                  className={chatExpanded ? "chat-textarea-expanded" : ""}
                  placeholder="어떤 부분을 수정할까요? (예: 4번 항목을 더 정중하게 바꿔줘)"
                  value={input}
                  onChange={e => setInput(e.target.value)}
                  onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendRevision(input); } }}
                />
                <input
                  ref={fileInputRef}
                  type="file"
                  style={{ display: "none" }}
                  onChange={e => { const f = e.target.files && e.target.files[0]; if (f) setAttachedFile(f); }}
                />
                <div className="chat-composer-actions">
                  <button
                    className="icon-btn chat-composer-iconbtn"
                    onClick={() => fileInputRef.current && fileInputRef.current.click()}
                    disabled={loading || riskChecking}
                    title="파일 첨부"
                    aria-label="파일 첨부"
                  >
                    <Icon name="upload" size={16} color="var(--color-neutral-fg-3)" />
                  </button>
                  <button
                    className="icon-btn chat-composer-iconbtn"
                    onClick={() => setChatExpanded(v => !v)}
                    title={chatExpanded ? "채팅창 줄이기" : "채팅창 늘리기"}
                    aria-label={chatExpanded ? "채팅창 줄이기" : "채팅창 늘리기"}
                  >
                    <span style={{ display: "inline-flex", transform: chatExpanded ? "rotate(180deg)" : "none", transition: "transform 0.2s" }}>
                      <Icon name="chevronD" size={16} color="var(--color-neutral-fg-3)" />
                    </span>
                  </button>
                  <span className="chat-composer-spacer" />
                  <button className="btn btn-primary btn-sm chat-composer-send"
                    onClick={() => sendRevision(input)} disabled={loading || riskChecking || !input.trim()}>
                    <Icon name="arrowUp" size={16} color="#fff" />
                  </button>
                </div>
              </div>
              <div className="chat-composer-hint">Shift+Enter로 줄바꿈, Enter로 전송</div>
            </div>
          </div>
        </div>
      </div>

      {/* 전폭 하단 버튼 행 */}
      {/* 전폭 증거 자료 행 — EvidenceUploader preview 모드 재사용 (FR-17) */}
      <div className="create-evidence-row">
        <h3 className="section-title" style={{ fontSize: 15, marginBottom: 12 }}>
          <Icon name="document" size={14} color="var(--color-neutral-fg-3)" /> 첨부한 증거 자료
        </h3>
        <EvidenceUploader mode="preview" evidenceList={evidenceList} aiExtract showDownloadButton={false} />
      </div>

      <div className="create-bottom-actions">
        <button className="btn btn-primary" onClick={onBack}>
          <Icon name="chevronL" size={14} color="#fff" /> 내용입력
        </button>
        <div className="create-bottom-actions-right">
          <div className="tooltip-wrap">
            <div className="tooltip-bubble">생성된 초안을 더욱 설득력있도록<br />AI 가 전략을 제안합니다.</div>
            <button className="btn btn-secondary" onClick={() => onStrategyPropose(sendRevision)} disabled={loading || riskChecking}>
              <Icon name="sparkle" size={14} /> 내편 전략 제안
            </button>
          </div>
          <button className="btn btn-secondary" onClick={onRegenerate} disabled={loading || riskChecking}>
            <Icon name="refresh" size={14} /> 다시 생성
          </button>
          <button className="btn btn-secondary" onClick={onDownload}>
            <Icon name="download" size={14} /> .docx 받기
          </button>
          <button className="btn btn-primary" onClick={handleComplete}>
            완료 <Icon name="chevronR" size={14} color="#fff" />
          </button>
        </div>
      </div>

    </div>
  );
}

// ── 단계 인디케이터 — StepIndicator 공통 컴포넌트 래핑 ─────────
const CREATE_STEPS = [
  { eyebrow: "STEP 1", label: "문서 정보 입력" },
  { eyebrow: "STEP 2", label: "초안 미리보기" },
  { eyebrow: "STEP 3", label: "수정 및 저장" },
];

function ClickableSteps({ current, onGoTo }) {
  return (
    <StepIndicator
      steps={CREATE_STEPS}
      current={current}
      size="md"
      clickable={true}
      onGoTo={onGoTo}
    />
  );
}

// ── DB 연동 헬퍼 ──────────────────────────────────────────────

// hash(#/create/3?doc_id=xxx)에서 doc_id 파싱
function getDocIdFromUrl() {
  const hash = window.location.hash;
  const qi = hash.indexOf("?");
  if (qi === -1) return null;
  return new URLSearchParams(hash.slice(qi + 1)).get("doc_id") || null;
}

// 폼 데이터 기반 자동 제목 생성
function _makeDocTitle(data, docType) {
  if (!data) return "(작성 중)";
  const receiver = data.receiver?.name || (typeof data.receiver === "string" ? data.receiver : "");
  const caseNum  = data.caseInfo?.case_num || "";
  if (docType === "notice")   return receiver ? `${receiver} - 내용증명` : "(작성 중)";
  if (docType === "brief")    return [caseNum, receiver].filter(Boolean).join(" ") + " - 준비서면" || "(작성 중)";
  if (docType === "rebuttal") return receiver ? `${receiver} 답변 반박` : "(작성 중)";
  return "(작성 중)";
}

// ── 메인 CreateScreen ─────────────────────────────────────────
window.CreateScreen = function CreateScreen({ initialStep = 1, initialDocType = "notice" }) {
  const [step, setStep]           = React.useState(initialStep);
  const [docType, setDocType]     = React.useState(initialDocType);
  const [formData, setFormData]   = React.useState(null);
  const [draftText, setDraftText] = React.useState("");
  const [generating, setGenerating] = React.useState(false);
  const [genError, setGenError]   = React.useState("");
  // 내편 전략 제안(Step 2) → Step 3 자동 수정 트리거 (FR-24)
  const [pendingRevision, setPendingRevision] = React.useState(null);

  // ── DB 연동 상태 ──────────────────────────────────────────────
  const [documentId, setDocumentId] = React.useState(null);
  const [docStatus,  setDocStatus]  = React.useState("draft");

  // ── 증거 파일 state (StepInput에서 CreateScreen으로 lift) ────
  const [evidenceFiles, setEvidenceFiles] = React.useState(() => {
    try { return JSON.parse(sessionStorage.getItem(DRAFT_STORAGE_KEY))?.evidenceFiles || []; }
    catch { return []; }
  });

  const handleEvidenceUpload = (fileList) => {
    const baseLen = evidenceFiles.length;
    const pending = fileList.map((f, k) => ({
      id: `evi-${Date.now()}-${baseLen + k}`,
      name: f.name,
      originalName: f.name,
      fileType: f.type || "",
      fileSize: f.size || 0,
      status: "uploading",
      evidenceNo: null,
      savedFilename: null,
      downloadUrl: "",
      date: null,
      summary: "",
      error: "",
    }));
    setEvidenceFiles(prev => [...prev, ...pending]);

    fileList.forEach((file, k) => {
      const chipId = pending[k].id;
      const seq = baseLen + k + 1;
      window.LawAPI.uploadEvidence({ file, docType, seq })
        .then(data => {
          if (!data || !data.evidenceNo || !data.savedFilename) {
            throw new Error("증거 정보를 받지 못했습니다.");
          }
          const downloadUrl = data.downloadUrl || window.LawAPI.evidenceDownloadUrl(data.savedFilename);
          setEvidenceFiles(cur => cur.map(ef => ef.id === chipId ? {
            ...ef,
            status: "done",
            evidenceNo: data.evidenceNo,
            originalName: data.filename || ef.originalName,
            savedFilename: data.savedFilename,
            downloadUrl,
            date: data.extractedDate || null,
            extractedDate: data.extractedDate || null,
            summary: data.summary || "",
            uploadedAt: new Date().toISOString(),
          } : ef));
        })
        .catch(err => {
          setEvidenceFiles(cur => cur.map(ef => ef.id === chipId ? {
            ...ef, status: "error", error: err.message || "업로드 실패",
          } : ef));
          if (window.ToastManager) {
            window.ToastManager.show({
              type: "error",
              message: `"${file.name}" 증거 파일 업로드에 실패했습니다. 잠시 후 다시 시도해 주세요.`,
            });
          }
        });
    });
  };

  const handleEvidenceRemove = (i) => setEvidenceFiles(prev => prev.filter((_, idx) => idx !== i));

  // ── URL doc_id로 기존 문서 복원 (로그인 상태에서만) ─────────────
  const revisionCountRef = React.useRef(0);
  React.useEffect(() => {
    const docId = getDocIdFromUrl();
    if (!docId) return;
    const restore = async () => {
      try {
        const doc = await window.LawAPI.documents.get(docId);
        setDocumentId(doc.id);
        setDocStatus(doc.status || "draft");
        if (doc.doc_type) setDocType(doc.doc_type);
        revisionCountRef.current = doc.revision_count || 0;
        if (doc.input_data) setFormData(doc.input_data);
        if (doc.draft_text) setDraftText(doc.draft_text);
        setStep(Math.min(Math.max(doc.current_step || 1, 1), 3));
      } catch (e) {
        console.error("[DB] 문서 복원 실패, sessionStorage fallback:", e.message);
      }
    };
    if (window.AuthStore?.getUserId?.()) {
      restore();
      return;
    }
    // 새로고침 직후에는 로그인 세션 복원이 끝나기 전이라 user id가 비어 있다 → 세션이 잡히면 1회 복원
    if (!window.AuthStore?.onAuthStateChange) return;
    let done = false;
    const unsubscribe = window.AuthStore.onAuthStateChange((_event, session) => {
      if (done || !session?.user) return;
      done = true;
      restore();
    });
    return () => { done = true; unsubscribe(); };
  }, []); // mount 1회

  // AI 수정 결과를 DB에 저장 (마이페이지 "이어서 수정" 시 최신 본문·수정 횟수 표시)
  const persistRevision = (text) => {
    if (!documentId) return;
    revisionCountRef.current += 1;
    window.LawAPI.documents.update(documentId, {
      draft_text: text,
      revision_count: revisionCountRef.current,
    }).catch(e => console.error("[DB] 수정본 저장 실패:", e.message));
  };

  // ── Chat state — Step2·3 공유 (StepEdit에서 CreateScreen으로 lift) ────
  const QUICK_SUGGESTIONS = ["더 강한 어조로", "더 정중한 표현으로", "법조항 인용 추가", "단락 요약"];
  const [chatMessages, setChatMessages] = React.useState([
    { role: "ai", text: "초안이 완성되었어요. 자연어로 자유롭게 수정 요청을 보내주세요.\n내용을 더 강하게/부드럽게 바꾸거나, 특정 문구를 추가/삭제할 수 있어요." }
  ]);
  const [chatLoading, setChatLoading] = React.useState(false);
  const [chatRiskChecking, setChatRiskChecking] = React.useState(false);

  // 공통 수정 실행 (게이트 통과 후). isPaid=true 면 무료 차감 생략.
  const applyChatRevision = async (userMsg, isPaid) => {
    setChatMessages(m => [...m, { role: "user", text: userMsg }]);
    setChatLoading(true);
    try {
      const revised = await window.LawAPI.revise({ draft: draftText, revisionRequest: userMsg, docType });
      setDraftText(revised);
      persistRevision(revised);
      setChatMessages(m => [...m, { role: "ai", text: "수정이 완료되었습니다. 미리보기에서 변경 내용을 확인해 주세요." }]);
      if (!isPaid) AuthStore.deductTrialRevision().catch(() => {});
    } catch (e) {
      setChatMessages(m => [...m, { role: "ai", text: `오류가 발생했습니다: ${e.message}` }]);
    }
    setChatLoading(false);
  };

  const sendRevision = async (text) => {
    if (!text.trim() || chatLoading || chatRiskChecking) return;

    // 베타 무료 기간(D-40a)에는 결제·무료 크레딧 게이트 없이 수정한다 (isPaid=true → 크레딧 차감 없음).
    if (window.isBetaFree()) {
      await applyChatRevision(text.trim(), true);
      return;
    }

    // 결제(구매)로 유료 권한을 보유하면 무료 수정 횟수 게이트를 건너뛴다 (FR-30).
    let hasPaidAccess = false;
    try {
      const access = await window.LawAPI.payment.accessCheck(docType);
      hasPaidAccess = access && access.accessType === "paid";
    } catch (_) {}

    if (hasPaidAccess) {
      await applyChatRevision(text.trim(), true);
      return;
    }

    const { data: credits } = await AuthStore.getCredits().catch(() => ({ data: null }));
    if (credits && credits.trial_revision_remaining <= 0) {
      const DOC_PRICES = { notice: 9900, brief: 49000, rebuttal: 69000 };
      const price = DOC_PRICES[docType] || 9900;
      const pendingText = text.trim();
      setChatMessages(m => [...m, {
        role: "ai",
        text: "무료 수정 횟수(3회)를 모두 사용했습니다.\n계속 수정하려면 해당 문서를 구매해 주세요.",
      }]);
      const chatMeta = DocTypeMeta(docType);
      // BUGFIX(버그2): 결제 성공 시 accessCheck 재조회 후 모달 없이 바로 수정 실행.
      window.openPaymentFlow({
        docType: chatMeta.name, price, priceLabel: price.toLocaleString() + "원",
        context: 'revision',
        onSuccess: async () => {
          let isPaid = false;
          try {
            const a = await window.LawAPI.payment.accessCheck(docType);
            isPaid = a && a.accessType === "paid";
            console.log("[payment] 결제 후 accessCheck:", a && a.accessType);
          } catch (_) {}
          await applyChatRevision(pendingText, isPaid || true);
        },
      });
      return;
    }

    // 무료 크레딧 보유 → 게이트 통과.
    await applyChatRevision(text.trim(), false);
  };

  const handleRiskCheck = () => {
    if (!draftText?.trim() || chatLoading || chatRiskChecking) return;
    setChatRiskChecking(true);
    setTimeout(() => {
      const warnings = [
        { original: "즉각 법적 조치를 취할 것", reason: "위협적 표현으로 오해 소지", suggestion: "법적 절차를 검토할 예정입니다", applied: false, dismissed: false },
        { original: "귀사의 과실이 명백하므로", reason: "단정적 표현 — 법적 다툼 여지", suggestion: "귀사의 행위로 인해 손해가 발생하였으므로", applied: false, dismissed: false },
      ];
      setChatMessages(m => [...m, { role: "risk-result", warnings }]);
      setChatRiskChecking(false);
    }, 1000);
  };

  const handleApplySuggestion = (msgIndex, warnIndex) => {
    const w = chatMessages[msgIndex].warnings[warnIndex];
    setDraftText(prev => prev.replace(w.original, w.suggestion));
    setChatMessages(msgs => msgs.map((m, mi) => {
      if (mi !== msgIndex) return m;
      return { ...m, warnings: m.warnings.map((w2, wi) => wi === warnIndex ? { ...w2, applied: true } : w2) };
    }));
  };

  const handleDismissWarning = (msgIndex, warnIndex) => {
    setChatMessages(msgs => msgs.map((m, mi) => {
      if (mi !== msgIndex) return m;
      return { ...m, warnings: m.warnings.map((w2, wi) => wi === warnIndex ? { ...w2, dismissed: true } : w2) };
    }));
  };

  const docTypeKorMap = { notice: "내용증명", brief: "준비서면", rebuttal: "상대방 반박문", appeal: "항소이유서", contract: "계약서" };
  const meta = DocTypeMeta(docType);

  // 실제 API 호출 (크레딧 확인 후 호출)
  const _executeGenerate = async (data, deductNotice = false) => {
    setFormData(data);
    setGenError("");
    setGenerating(true);
    setStep(2);

    // DB: doc row가 없고 로그인 상태이면 신규 생성
    let currentDocId = documentId;
    if (!currentDocId) {
      const uid = window.AuthStore?.getUserId?.();
      if (uid) {
        try {
          const doc = await window.LawAPI.documents.create(docType);
          currentDocId = doc.id;
          setDocumentId(doc.id);
          setDocStatus("draft");
          const h = window.location.hash;
          history.replaceState(null, "", h + (h.includes("?") ? "&" : "?") + "doc_id=" + doc.id);
        } catch (e) {
          console.error("[DB] 문서 row 생성 실패:", e.message);
        }
      }
    }

    try {
      const draft = await window.LawAPI.generate(data);
      setDraftText(draft);

      // DB: 초안 저장
      if (currentDocId) {
        window.LawAPI.documents.update(currentDocId, {
          title: _makeDocTitle(data, docType),
          status: "generated",
          current_step: 2,
          input_data: data,
          draft_text: draft,
        }).then(() => setDocStatus("generated"))
          .catch(e => console.error("[DB] 초안 저장 실패:", e.message));
      }

      if (deductNotice) {
        AuthStore.deductTrialNotice().catch(() => {}); // 차감 실패 시 UI는 진행
      }
    } catch (e) {
      // FR-30: 문서 접근 권한 게이트 (서버 403 분기). 실제 API는 mock이므로
      // 에러 객체의 status/code 필드만 분기하고 LawAPI 호출 로직은 변경하지 않음.
      const code = e && (e.code || (e.body && e.body.error));
      const status = e && e.status;
      if (status === 403 || code === "PAYMENT_REQUIRED" || code === "REVISION_LIMIT_EXCEEDED") {
        setGenerating(false);
        if (code === "REVISION_LIMIT_EXCEEDED") {
          if (window.ToastManager) {
            window.ToastManager.show({ type: "error", message: "대화형 수정 횟수(3회)를 모두 사용하셨습니다." });
          }
          return;
        }
        // PAYMENT_REQUIRED → 결제 모달 자동 표시
        const p = DOC_PRICES[docType];
        if (p) {
          window.openPaymentFlow({
            docType: p.name,
            price: p.price,
            priceLabel: p.label,
            onSuccess: () => _executeGenerate(data, false),
          });
        }
        return;
      }
      // 생성 실패 시 facts·request·timeline을 sessionStorage에 자동 저장 → 이전 버튼 클릭 시 복원
      try {
        const prev = JSON.parse(sessionStorage.getItem(DRAFT_STORAGE_KEY)) || {};
        sessionStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify({
          ...prev,
          docType: data.docType || docType,
          facts: data.facts || prev.facts || "",
          request: data.request || prev.request || "",
          timeline: (data.timelineEvents || []).map(ev => ({ date: ev.time || "", event: ev.content || "" })),
        }));
      } catch (_) {}
      // 상태 코드별 사용자 안내 메시지 (FR-30 403은 위에서 처리)
      const _STATUS_MSG = {
        400: "입력값을 확인해주세요.",
        401: "로그인이 필요합니다.",
        402: "결제가 필요한 문서입니다.",
        500: "AI 문서 생성 설정 또는 서버 처리 중 문제가 발생했습니다.",
        504: "생성 시간이 초과되었습니다. 입력 내용을 조금 줄이거나 다시 시도해주세요.",
      };
      setGenError(_STATUS_MSG[status] || e.message || "초안 생성에 실패했습니다.");
    }
    setGenerating(false);
  };

  // 문서 종류별 유료 가격 (내용증명은 무료 체험 후 결제, 나머지는 항상 결제 선행)
  const DOC_PRICES = {
    notice:   { name: "내용증명",       price: 9900,  label: "9,900원" },
    brief:    { name: "준비서면",       price: 49000, label: "49,000원" },
    rebuttal: { name: "상대방 반박문",  price: 69000, label: "69,000원" },
  };

  const generate = async (data) => {
    // 베타 무료 기간(D-40a)에는 크레딧 확인·결제·무료 체험 차감 없이 바로 생성한다.
    if (window.isBetaFree()) {
      await _executeGenerate(data, false);
      return;
    }
    if (docType === "notice") {
      // 내용증명: 무료 체험 크레딧 확인 후 생성
      const { data: credits } = await AuthStore.getCredits().catch(() => ({ data: null }));
      if (credits && credits.trial_notice_remaining <= 0) {
        // 크레딧 소진 → 결제 먼저
        const p = DOC_PRICES.notice;
        window.openPaymentFlow({
          docType: p.name,
          price: p.price,
          priceLabel: p.label,
          onSuccess: () => _executeGenerate(data, false),
        });
        return;
      }
      // 크레딧 있음(또는 조회 실패 시 허용) → 생성 후 차감
      await _executeGenerate(data, credits !== null);
    } else {
      // 유료 문서 → 결제 확인 후 생성
      const p = DOC_PRICES[docType];
      if (p) {
        window.openPaymentFlow({
          docType: p.name,
          price: p.price,
          priceLabel: p.label,
          onSuccess: () => _executeGenerate(data, false),
        });
      } else {
        await _executeGenerate(data, false);
      }
    }
  };

  // 내편 전략 제안 → Step 3 이동 후 자동 수정 트리거 (FR-24)
  const handleStrategyRevise = (strategyText) => {
    setPendingRevision(strategyText);
    _goToStep3();
  };

  // Step 2 → Step 3 전환 (DB PATCH 포함)
  const _goToStep3 = () => {
    setStep(3);
    if (documentId && !["saved", "delivered"].includes(docStatus)) {
      window.LawAPI.documents.update(documentId, {
        status: "in_review",
        current_step: 3,
        input_data: formData,
        draft_text: draftText,
      }).then(() => setDocStatus("in_review"))
        .catch(e => console.error("[DB] Step3 전환 저장 실패:", e.message));
    }
  };

  const handleDownload = async () => {
    if (!draftText) return;
    try {
      await window.LawAPI.downloadDocx({ text: draftText, title: docTypeKorMap[docType] || docType });
      // 다운로드 성공 시에만 saved 상태로 업데이트
      if (documentId) {
        window.LawAPI.documents.update(documentId, {
          status: "saved",
          current_step: 3,
        }).then(() => setDocStatus("saved"))
          .catch(e => console.error("[DB] saved 업데이트 실패:", e.message));
      }
    } catch (e) {
      alert("다운로드 오류: " + e.message);
    }
  };

  return (
    <div className="screen" style={{ minHeight: 900 }}>
      <TopNav active="create" />
      <div className="screen-content" style={{ padding: "24px 48px" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", marginBottom: 16 }}>
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: "var(--color-neutral-fg-3)" }}>
              <Icon name="home" size={14} color="var(--color-neutral-fg-3)" />
              <a href="#/" style={{ color: "inherit" }}>홈</a>
              <Icon name="chevronR" size={12} color="var(--color-neutral-fg-3)" />
              <span>문서 생성</span>
              <Icon name="chevronR" size={12} color="var(--color-neutral-fg-3)" />
              <span style={{ color: "var(--color-neutral-fg-1)", fontWeight: 600 }}>{meta.name}</span>
            </div>
            <h1 style={{ fontSize: 26, fontWeight: 700, letterSpacing: "-0.02em", margin: "8px 0 0" }}>
              새 {meta.name} 만들기
            </h1>
          </div>
        </div>

        <div style={{ marginBottom: 24 }}>
          <ClickableSteps current={step} onGoTo={n => { if (n === 1) setStep(1); }} />
        </div>

        <div style={{ background: "#fff", border: "1px solid var(--color-neutral-stroke-2)", borderRadius: "var(--radius-xl)" }}>
          {step === 1 && (
            <StepInput
              docType={docType}
              setDocType={setDocType}
              onSubmit={generate}
              evidenceFiles={evidenceFiles}
              onEvidenceUpload={handleEvidenceUpload}
              onEvidenceRemove={handleEvidenceRemove}
            />
          )}
          {step === 2 && (
            <StepPreview
              docType={docType}
              draftText={draftText}
              generating={generating}
              genError={genError}
              onBack={() => setStep(1)}
              onNext={_goToStep3}
              onRegenerate={() => formData && generate(formData)}
              onDownload={handleDownload}
              onStrategyRevise={handleStrategyRevise}
              chatMessages={chatMessages}
              sendRevision={sendRevision}
              chatLoading={chatLoading}
              chatRiskChecking={chatRiskChecking}
              handleRiskCheck={handleRiskCheck}
              handleApplySuggestion={handleApplySuggestion}
              handleDismissWarning={handleDismissWarning}
              quickSuggestions={QUICK_SUGGESTIONS}
              evidenceList={(formData && formData.evidence_list) || []}
            />
          )}
          {step === 3 && (
            <StepEdit
              docType={docType}
              draftText={draftText}
              setDraftText={setDraftText}
              onRevised={persistRevision}
              evidenceList={(formData && formData.evidence_list) || []}
              pendingRevision={pendingRevision}
              onPendingRevisionHandled={() => setPendingRevision(null)}
              onBack={() => setStep(2)}
              onRegenerate={() => formData && generate(formData)}
              onDownload={handleDownload}
            />
          )}
        </div>

      </div>
      <LegalNotice />
      <SiteFooter />
    </div>
  );
};
