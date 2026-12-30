import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Bot,
  ChevronDown,
  ChevronRight,
  FileCode2,
  GitBranch,
  Loader2,
  Send,
  ShieldAlert,
  Sparkles,
  Trash2,
  User,
} from 'lucide-react';
import { askRepositoryChat } from '../services/api';
import { resolveEvidenceState } from '../utils/assistantEvidence';
import { isCurrentRepoRequest } from '../utils/previewActions';
import { parseMarkdownBlocks } from '../utils/safeMarkdown';

function renderInlineTokens(tokens, keyPrefix) {
  return tokens.map((token, idx) => {
    const key = `${keyPrefix}-${idx}`;
    if (token.type === 'bold') {
      return (
        <strong key={key} className="font-semibold text-white">
          {token.value}
        </strong>
      );
    }
    if (token.type === 'code') {
      return (
        <code
          key={key}
          className="rounded border border-white/15 bg-black/50 px-1.5 py-0.5 font-mono text-[12.5px] text-violet-200"
        >
          {token.value}
        </code>
      );
    }
    return token.value;
  });
}

function SafeMarkdown({ text }) {
  const blocks = parseMarkdownBlocks(text);
  if (blocks.length === 0) return null;

  return (
    <div className="space-y-2.5 text-[14.5px] leading-relaxed text-zinc-100">
      {blocks.map((block, idx) => {
        const key = `md-${idx}`;
        if (block.type === 'heading') {
          const sizeClass =
            block.level <= 2
              ? 'text-base font-bold text-white'
              : 'text-[14.5px] font-semibold text-violet-100';
          return (
            <h4 key={key} className={`pt-1 font-display ${sizeClass}`}>
              {renderInlineTokens(block.tokens, key)}
            </h4>
          );
        }
        if (block.type === 'ul') {
          return (
            <ul key={key} className="list-disc space-y-1 pl-5 marker:text-violet-300">
              {block.items.map((itemTokens, itemIdx) => (
                <li key={`${key}-li-${itemIdx}`}>
                  {renderInlineTokens(itemTokens, `${key}-li-${itemIdx}`)}
                </li>
              ))}
            </ul>
          );
        }
        if (block.type === 'ol') {
          return (
            <ol key={key} className="list-decimal space-y-1 pl-5 marker:text-violet-300">
              {block.items.map((itemTokens, itemIdx) => (
                <li key={`${key}-li-${itemIdx}`}>
                  {renderInlineTokens(itemTokens, `${key}-li-${itemIdx}`)}
                </li>
              ))}
            </ol>
          );
        }
        return (
          <p key={key}>
            {block.lines.map((lineTokens, lineIdx) => (
              <span key={`${key}-l-${lineIdx}`}>
                {lineIdx > 0 && <br />}
                {renderInlineTokens(lineTokens, `${key}-l-${lineIdx}`)}
              </span>
            ))}
          </p>
        );
      })}
    </div>
  );
}

const SUGGESTED_QUESTIONS = [
  'Explain the architecture of this repository.',
  'How does authentication work in this codebase?',
  'Which API routes and controllers are implemented?',
  'What are the main frontend components and their responsibilities?',
];

const CONFIDENCE_STYLES = {
  high: 'border-[#A78BFA]/40 bg-[#A78BFA]/15 text-[#A78BFA]',
  medium: 'border-amber-400/40 bg-amber-500/15 text-amber-300',
  low: 'border-rose-400/40 bg-rose-500/15 text-rose-300',
  unverified: 'border-rose-400/50 bg-rose-500/20 text-rose-200',
  general: 'border-sky-400/35 bg-sky-500/15 text-sky-200',
};

export default function RepositoryAssistant({
  repositoryId,
  repositoryName,
  onOpenArchitecture,
  onOpenSource,
  isAnonymousPreview = false,
  previewQuota = null,
  onPreviewQuotaChange = null,
  onRequireAuth = null,
}) {
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [expandedEvidence, setExpandedEvidence] = useState({});
  const requestIdRef = useRef(0);
  const activeRepoIdRef = useRef(repositoryId);

  useEffect(() => {
    activeRepoIdRef.current = repositoryId;
    requestIdRef.current += 1;
    setMessages([]);
    setInput('');
    setLoading(false);
    setErrorMsg('');
    setExpandedEvidence({});
  }, [repositoryId]);

  const toggleEvidence = (msgId) => {
    setExpandedEvidence((prev) => ({
      ...prev,
      [msgId]: !prev[msgId],
    }));
  };

  const handleSend = async (overrideQuestion = null) => {
    const questionText = (overrideQuestion ?? input).trim();
    if (!questionText || !repositoryId || loading) return;

    const requestId = ++requestIdRef.current;
    const requestedRepositoryId = repositoryId;

    const userMsg = {
      id: `user-${Date.now()}`,
      role: 'user',
      text: questionText,
    };

    setMessages((prev) => [...prev, userMsg]);
    if (!overrideQuestion) {
      setInput('');
    }
    setErrorMsg('');
    setLoading(true);

    try {
      const res = await askRepositoryChat(requestedRepositoryId, questionText);
      if (
        !isCurrentRepoRequest({
          requestId,
          activeRequestId: requestIdRef.current,
          requestedRepositoryId,
          activeRepositoryId: activeRepoIdRef.current,
        })
      ) {
        return;
      }
      if (res?.previewQuota && onPreviewQuotaChange) {
        onPreviewQuotaChange(res.previewQuota);
      }
      const data = res?.data || {};
      const assistantId = `assistant-${Date.now()}`;

      setMessages((prev) => [
        ...prev,
        {
          id: assistantId,
          role: 'assistant',
          text: data.answer || 'No response received.',
          evidence: Array.isArray(data.evidence) ? data.evidence : [],
          filesReferenced: Array.isArray(data.filesReferenced) ? data.filesReferenced : [],
          confidence: data.confidence || 'medium',
          limitations: Array.isArray(data.limitations) ? data.limitations : [],
          followUpSuggestions: Array.isArray(data.followUpSuggestions)
            ? data.followUpSuggestions
            : [],
          model: data.model || null,
          fallbackUsed: Boolean(data.fallbackUsed),
          providerDiagnostic: data.providerDiagnostic || null,
          reusedTracesCount: data.reusedTracesCount || 0,
          droppedEvidenceCount: data.droppedEvidenceCount || 0,
          conversationContext: data.conversationContext || null,
        },
      ]);

      if (Array.isArray(data.evidence) && data.evidence.length > 0) {
        setExpandedEvidence((prev) => ({ ...prev, [assistantId]: true }));
      }
    } catch (err) {
      if (
        !isCurrentRepoRequest({
          requestId,
          activeRequestId: requestIdRef.current,
          requestedRepositoryId,
          activeRepositoryId: activeRepoIdRef.current,
        })
      ) {
        return;
      }
      if (err?.response?.data?.previewQuota && onPreviewQuotaChange) {
        onPreviewQuotaChange(err.response.data.previewQuota);
      }
      setErrorMsg(
        err?.response?.data?.error ||
          err?.message ||
          'Unable to get an answer from Repository AI Assistant.'
      );
    } finally {
      if (
        isCurrentRepoRequest({
          requestId,
          activeRequestId: requestIdRef.current,
          requestedRepositoryId,
          activeRepositoryId: activeRepoIdRef.current,
        })
      ) {
        setLoading(false);
      }
    }
  };

  const handleClear = () => {
    setMessages([]);
    setErrorMsg('');
    setExpandedEvidence({});
  };

  return (
    <section className="mx-auto mb-12 max-w-7xl px-6">
      <div className="overflow-hidden rounded-3xl border border-white/[0.1] bg-[#09090c] shadow-2xl">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.08] bg-[#0d0e13] px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-violet-400/40 bg-violet-500/15 text-violet-300">
              <Sparkles className="h-5 w-5" />
            </div>
            <div>
              <h2 className="font-display text-base font-bold text-white">
                Repository AI Assistant
              </h2>
              <p className="font-mono text-xs text-zinc-300">
                Evidence-grounded answers for{' '}
                <span className="font-semibold text-violet-300">{repositoryName || 'active repository'}</span>{' '}
                using AST, graph, trace, and source excerpts
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {onOpenArchitecture && (
              <button
                type="button"
                onClick={onOpenArchitecture}
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-[#141622] px-3 py-1.5 font-mono text-[11px] font-medium text-zinc-200 transition hover:border-violet-400/50 hover:text-white cursor-pointer"
              >
                <GitBranch className="h-3.5 w-3.5 text-violet-300" />
                Architecture Graph
              </button>
            )}
            <button
              type="button"
              onClick={handleClear}
              disabled={messages.length === 0 && !errorMsg}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-[#141622] px-3 py-1.5 font-mono text-[11px] font-medium text-zinc-200 transition hover:border-white/30 hover:text-white disabled:opacity-40 cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Clear
            </button>
          </div>
        </div>

        <div className="p-6">

        {/* Preview Privacy Disclosure & Quota */}
        {isAnonymousPreview && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-400/25 bg-amber-500/[0.06] px-3.5 py-2.5 font-mono text-[11px] text-amber-200">
            <span>
              Preview mode: relevant code excerpts and your question are sent to Google Gemini to generate grounded answers.
              {previewQuota && (
                <span className="ml-2 font-semibold text-white">
                  {previewQuota.remaining} / {previewQuota.limit} questions remaining.
                </span>
              )}
            </span>
            {previewQuota?.remaining === 0 && onRequireAuth && (
              <button
                type="button"
                onClick={() => onRequireAuth('Sign in or register to continue asking AI questions.')}
                className="aevryn-btn-primary rounded-lg px-3 py-1 text-[10px] font-semibold text-white cursor-pointer"
              >
                Sign In to Continue
              </button>
            )}
          </div>
        )}

        {/* Suggested Questions */}
        {messages.length === 0 && (
          <div className="mt-4">
            <div className="font-mono text-[11px] font-semibold tracking-wider text-zinc-400 uppercase">
              Suggested Questions
            </div>
            <div className="mt-2.5 flex flex-wrap gap-2">
              {SUGGESTED_QUESTIONS.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => handleSend(q)}
                  disabled={loading}
                  className="rounded-xl border border-white/12 bg-[#12141e] px-3.5 py-2 text-left font-mono text-xs text-zinc-200 transition hover:border-violet-400/50 hover:bg-violet-500/15 hover:text-white cursor-pointer"
                >
                  {q}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Messages */}
        <div className="mt-5 max-h-[540px] space-y-4 overflow-y-auto pr-1">
          {messages.map((msg) => {
            if (msg.role === 'user') {
              return (
                <div key={msg.id} className="flex justify-end">
                  <div className="flex max-w-2xl items-start gap-2.5 rounded-2xl border border-indigo-400/40 bg-[#1c2142] px-4 py-3 text-sm font-medium text-white shadow-sm">
                    <User className="mt-0.5 h-4 w-4 shrink-0 text-sky-300" />
                    <p className="whitespace-pre-wrap">{msg.text}</p>
                  </div>
                </div>
              );
            }

            const isEvOpen = Boolean(expandedEvidence[msg.id]);
            const evidenceState = resolveEvidenceState(msg);
            const confClass =
              CONFIDENCE_STYLES[evidenceState.badgeTone] || CONFIDENCE_STYLES.low;

            return (
              <div key={msg.id} className="flex justify-start">
                <div className="w-full max-w-4xl rounded-2xl border border-white/[0.12] bg-[#12141d] p-5 shadow-md">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] pb-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <Bot className="h-4 w-4 text-violet-300" />
                      <span className="font-mono text-xs font-semibold text-white">
                        Aevryn Assistant
                      </span>
                      <span
                        className={`rounded-md border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase ${confClass}`}
                      >
                        {evidenceState.badgeLabel}
                      </span>
                      {evidenceState.mode === 'suppressed' && (
                        <span className="rounded-md border border-violet-400/35 bg-violet-500/15 px-2 py-0.5 font-mono text-[10px] text-violet-200">
                          Internal grounding: {evidenceState.internalEvidenceCount} source{evidenceState.internalEvidenceCount === 1 ? '' : 's'} · citations hidden
                        </span>
                      )}
                      {msg.reusedTracesCount > 0 && (
                        <span className="rounded-md border border-cyan-400/35 bg-cyan-500/15 px-2 py-0.5 font-mono text-[10px] text-cyan-200">
                          Reused {msg.reusedTracesCount} trace{msg.reusedTracesCount > 1 ? 's' : ''}
                        </span>
                      )}
                    </div>
                    {msg.fallbackUsed ? (
                      <span className="rounded-md border border-amber-400/40 bg-amber-500/15 px-2 py-0.5 font-mono text-[10px] text-amber-200">
                        Deterministic fallback{msg.providerDiagnostic ? ` · ${msg.providerDiagnostic}` : ''}
                      </span>
                    ) : (
                      msg.model && (
                        <span className="font-mono text-[10px] text-zinc-400">
                          {msg.model}
                        </span>
                      )
                    )}
                  </div>

                  <div className="mt-3.5">
                    <SafeMarkdown text={msg.text} />
                  </div>

                  {evidenceState.showUnverifiedWarning && (
                    <div className="mt-3 flex items-start gap-2 rounded-lg border border-rose-400/35 bg-rose-500/12 px-3 py-2 font-mono text-[11px] text-rose-100">
                      <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-300" />
                      <span>
                        <strong className="font-semibold text-rose-200">Unverified:</strong>{' '}
                        No supporting repository evidence was returned for this answer. Treat claims here as unconfirmed.
                      </span>
                    </div>
                  )}

                  {/* Evidence Toggle */}
                  <div className="mt-4">
                    <button
                      type="button"
                      onClick={() => toggleEvidence(msg.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#0c0e15] px-3 py-1.5 font-mono text-[11px] font-medium text-zinc-200 transition hover:border-violet-400/45 hover:text-white cursor-pointer"
                    >
                      {isEvOpen ? (
                        <ChevronDown className="h-3.5 w-3.5 text-violet-300" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5 text-violet-300" />
                      )}
                      Code Evidence ({evidenceState.visibleEvidenceCount}) & Files ({evidenceState.visibleFilesCount})
                    </button>

                    {isEvOpen && (
                      <div className="mt-3 space-y-3 rounded-xl border border-white/[0.1] bg-[#090b10] p-3.5 font-mono text-xs">
                        {evidenceState.mode === 'visible' && msg.evidence.length > 0 ? (
                          <div className="space-y-2">
                            {msg.evidence.map((ev, idx) => (
                              <button
                                key={`${ev.filePath}-${idx}`}
                                type="button"
                                onClick={() =>
                                  onOpenSource?.({
                                    filePath: ev.filePath,
                                    lineStart: ev.lineStart || 1,
                                    lineEnd: ev.lineEnd || ev.lineStart || 1,
                                    title: 'AI Assistant Evidence',
                                    evidence: ev.description,
                                  })
                                }
                                className="w-full rounded-lg border border-white/[0.1] bg-[#12141e] p-3 text-left transition hover:border-violet-400/50 hover:bg-[#181b29] cursor-pointer"
                              >
                                <div className="flex flex-wrap items-center gap-2 text-[11px]">
                                  <FileCode2 className="h-3.5 w-3.5 text-violet-300" />
                                  <span className="font-semibold text-white">{ev.filePath}</span>
                                  {ev.lineStart && (
                                    <span className="rounded bg-white/[0.08] px-1.5 py-0.5 text-[10px] text-zinc-200">
                                      L{ev.lineStart}
                                      {ev.lineEnd && ev.lineEnd !== ev.lineStart
                                        ? `–L${ev.lineEnd}`
                                        : ''}
                                    </span>
                                  )}
                                  {onOpenSource && (
                                    <span className="ml-auto text-[10px] font-medium text-sky-300">
                                      View Source →
                                    </span>
                                  )}
                                </div>
                                <p className="mt-1 text-[11px] leading-relaxed text-zinc-300">{ev.description}</p>
                              </button>
                            ))}
                          </div>
                        ) : evidenceState.mode === 'suppressed' ? (
                          <p className="text-[11px] leading-relaxed text-violet-200">
                            Grounded in {evidenceState.internalEvidenceCount} internal evidence item
                            {evidenceState.internalEvidenceCount === 1 ? '' : 's'} across{' '}
                            {evidenceState.internalFilesCount} file
                            {evidenceState.internalFilesCount === 1 ? '' : 's'}. Inline citations are
                            hidden for this conversational follow-up — ask for the implementation or
                            source code to view them.
                          </p>
                        ) : evidenceState.isGeneralKnowledge ? (
                          <p className="text-[11px] text-zinc-300">
                            General programming concept explanation — no repository citations apply.
                          </p>
                        ) : (
                          <p className="text-[11px] text-rose-200">
                            Unverified: no supporting line-level or file-level repository evidence was
                            returned for this answer.
                          </p>
                        )}

                        {msg.filesReferenced.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1.5 border-t border-white/[0.08] pt-2.5">
                            <span className="text-[10px] text-zinc-400 uppercase">
                              Referenced Files:
                            </span>
                            {msg.filesReferenced.map((file) => (
                              <button
                                key={file}
                                type="button"
                                onClick={() =>
                                  onOpenSource?.({
                                    filePath: file,
                                    lineStart: 1,
                                    lineEnd: 1,
                                    title: 'Referenced File',
                                  })
                                }
                                className="rounded border border-white/15 bg-[#12141e] px-2 py-0.5 text-[10px] text-zinc-200 transition hover:border-violet-400/50 hover:text-violet-300 cursor-pointer"
                              >
                                {file}
                              </button>
                            ))}
                          </div>
                        )}

                        {msg.limitations.length > 0 && (
                          <div className="rounded-lg border border-amber-400/35 bg-amber-500/15 p-3 text-[11px] text-amber-100">
                            <div className="flex items-center gap-1.5 font-semibold text-amber-200">
                              <ShieldAlert className="h-3.5 w-3.5" />
                              Limitations & Uncertainties
                            </div>
                            <ul className="mt-1 list-disc space-y-0.5 pl-4">
                              {msg.limitations.map((lim, i) => (
                                <li key={i}>{lim}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Follow-up Suggestions */}
                  {msg.followUpSuggestions.length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {msg.followUpSuggestions.map((s) => (
                        <button
                          key={s}
                          type="button"
                          onClick={() => handleSend(s)}
                          disabled={loading}
                          className="rounded-lg border border-white/12 bg-[#0d0f18] px-2.5 py-1 font-mono text-[11px] text-zinc-300 transition hover:border-violet-400/45 hover:text-violet-200 cursor-pointer"
                        >
                          {s}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            );
          })}

          {loading && (
            <div className="flex items-center gap-2 rounded-xl border border-white/[0.1] bg-[#12141d] px-4 py-3 font-mono text-xs text-zinc-200">
              <Loader2 className="h-4 w-4 animate-spin text-violet-300" />
              Retrieving repository evidence and generating grounded explanation...
            </div>
          )}
        </div>

        {/* Error Banner */}
        {errorMsg && (
          <div className="mt-4 flex items-center gap-2 rounded-xl border border-red-400/35 bg-red-500/15 px-4 py-3 font-mono text-xs text-red-100">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Input Form */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSend();
          }}
          className="mt-5 flex items-center gap-2.5"
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask about architecture, auth flow, routes, dependencies, or a file..."
            maxLength={1000}
            disabled={loading}
            className="flex-1 rounded-xl border border-white/15 bg-[#12141e] px-4 py-3 font-mono text-xs text-white placeholder-zinc-400 outline-none focus:border-violet-400/70 disabled:opacity-50"
          />
          <button
            type="submit"
            disabled={loading || !input.trim()}
            className="aevryn-btn-blue inline-flex items-center gap-2 rounded-xl px-5 py-3 font-mono text-xs font-semibold text-white transition disabled:opacity-40 cursor-pointer"
          >
            <Send className="h-3.5 w-3.5" />
            Ask AI
          </button>
        </form>
        </div>
      </div>
    </section>
  );
}
