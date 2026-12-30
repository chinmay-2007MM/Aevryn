import { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Loader2,
  Mail,
  MessageSquareHeart,
  Send,
  Star,
} from 'lucide-react';
import { submitFeedback } from '../services/api';

const CATEGORIES = [
  { value: 'bug', label: 'Bug Report' },
  { value: 'feature', label: 'Feature Request' },
  { value: 'accuracy', label: 'Analysis Accuracy' },
  { value: 'ui_ux', label: 'UI / UX Suggestion' },
  { value: 'performance', label: 'Performance' },
  { value: 'general', label: 'General Feedback' },
];

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export default function FeedbackPage({ user = null, activeRepo = null, onNavigate }) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState(user?.email || '');
  const [category, setCategory] = useState('general');
  const [rating, setRating] = useState(0);
  const [subject, setSubject] = useState('');
  const [repositoryUrl, setRepositoryUrl] = useState('');
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [submitted, setSubmitted] = useState(null);

  useEffect(() => {
    if (user?.email && !email) {
      setEmail(user.email);
    }
  }, [user?.email, email]);

  const validate = () => {
    const trimmedName = name.trim();
    if (trimmedName.length < 2 || trimmedName.length > 100) {
      return 'Please enter your name (2 to 100 characters).';
    }
    const trimmedEmail = email.trim();
    if (!EMAIL_PATTERN.test(trimmedEmail)) {
      return 'Please enter a valid email address so we can follow up if needed.';
    }
    const trimmedSubject = subject.trim();
    if (trimmedSubject.length < 3 || trimmedSubject.length > 120) {
      return 'Please enter a short subject (3 to 120 characters).';
    }
    const trimmedRepo = repositoryUrl.trim();
    if (trimmedRepo) {
      try {
        const parsed = new URL(trimmedRepo);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          return 'Repository URL must start with http:// or https://.';
        }
      } catch {
        return 'Please enter a valid repository URL or leave that field blank.';
      }
    }
    const trimmedMsg = message.trim();
    if (trimmedMsg.length < 10 || trimmedMsg.length > 4000) {
      return 'Please share detailed feedback (at least 10 characters).';
    }
    return '';
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrorMsg('');

    const validationError = validate();
    if (validationError) {
      setErrorMsg(validationError);
      return;
    }

    setSubmitting(true);
    try {
      const res = await submitFeedback({
        name: name.trim(),
        email: email.trim(),
        category,
        rating: rating > 0 ? rating : null,
        subject: subject.trim(),
        message: message.trim(),
        repositoryUrl: repositoryUrl.trim() || null,
        page: activeRepo?.name ? `repo:${activeRepo.name}` : 'feedback',
      });
      setSubmitted(res?.feedback || { id: 'submitted', status: 'received' });
    } catch (err) {
      setErrorMsg(
        err?.response?.data?.error ||
          err?.message ||
          'Unable to submit feedback right now. Please try again.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetForm = () => {
    setSubject('');
    setRepositoryUrl('');
    setMessage('');
    setRating(0);
    setCategory('general');
    setErrorMsg('');
    setSubmitted(null);
  };

  return (
    <div className="animate-fade-up bg-[#f6f7fb] pb-20">
      {/* Header Band matching Workspace / OpenReplay style */}
      <div className="aevryn-hero-bg px-6 pt-12 pb-24 text-white">
        <div className="mx-auto max-w-4xl">
          <div className="font-mono text-xs text-indigo-200/80">
            Platform <span className="mx-1.5 text-indigo-400">›</span>{' '}
            <span className="text-white">Feedback</span>
          </div>
          <div className="mt-5 flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-indigo-300/30 bg-white/[0.08] text-sky-300">
              <MessageSquareHeart className="h-5 w-5" />
            </div>
            <h1 className="font-display text-3xl font-bold tracking-tight text-white sm:text-4xl">
              Share your feedback
            </h1>
          </div>
          <p className="mt-3 max-w-2xl text-sm leading-relaxed text-indigo-100/80 sm:text-base">
            Help us improve Aevryn. Report bugs, flag analysis inaccuracies, or suggest features
            and language support you would like to see next.
          </p>
        </div>
      </div>

      {/* Main Card */}
      <div className="relative z-10 mx-auto -mt-14 max-w-4xl px-6">
        <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-[0_24px_60px_-24px_rgba(15,23,42,0.18)] md:p-8">
          {submitted ? (
            <div className="py-10 text-center">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-emerald-200 bg-emerald-50 text-emerald-600">
                <CheckCircle2 className="h-7 w-7" />
              </div>
              <h2 className="mt-5 font-display text-2xl font-bold text-slate-950">
                Thank you for your feedback!
              </h2>
              <p className="mx-auto mt-2 max-w-md text-sm text-slate-600">
                We have received your submission and will use it to improve Aevryn. If a follow-up
                is needed, we will reach out to <span className="font-medium text-slate-900">{email}</span>.
              </p>
              {submitted.id && (
                <p className="mt-3 font-mono text-[11px] text-slate-500">
                  Reference ID: <span className="text-slate-800">{submitted.id}</span>
                </p>
              )}
              <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={handleResetForm}
                  className="rounded-full border border-slate-300 bg-white px-5 py-2.5 text-xs font-semibold text-slate-700 transition hover:border-slate-500 hover:text-slate-950 cursor-pointer"
                >
                  Send Another Feedback
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('workspace')}
                  className="aevryn-btn-blue inline-flex items-center gap-1.5 rounded-full px-6 py-2.5 text-xs font-semibold text-white transition cursor-pointer"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  Back to Workspace
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-5" noValidate>
              <div className="grid gap-5 sm:grid-cols-2">
                <div>
                  <label htmlFor="fb-name" className="block text-xs font-semibold text-slate-800">
                    Full Name <span className="text-rose-500">*</span>
                  </label>
                  <input
                    id="fb-name"
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    disabled={submitting}
                    maxLength={100}
                    placeholder="Your name"
                    className="mt-1.5 w-full rounded-xl border border-slate-300 bg-slate-50/70 px-3.5 py-2.5 text-sm text-slate-900 placeholder-slate-400 outline-none transition focus:border-[#394eff] focus:bg-white focus:ring-2 focus:ring-[#394eff]/15 disabled:opacity-60"
                  />
                </div>

                <div>
                  <label htmlFor="fb-email" className="block text-xs font-semibold text-slate-800">
                    Email Address <span className="text-rose-500">*</span>
                  </label>
                  <div className="relative mt-1.5">
                    <Mail className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      id="fb-email"
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      disabled={submitting}
                      maxLength={254}
                      placeholder="you@example.com"
                      className="w-full rounded-xl border border-slate-300 bg-slate-50/70 py-2.5 pr-3.5 pl-10 text-sm text-slate-900 placeholder-slate-400 outline-none transition focus:border-[#394eff] focus:bg-white focus:ring-2 focus:ring-[#394eff]/15 disabled:opacity-60"
                    />
                  </div>
                </div>
              </div>

              <div className="grid gap-5 sm:grid-cols-2">
                <div>
                  <label htmlFor="fb-category" className="block text-xs font-semibold text-slate-800">
                    Category <span className="text-rose-500">*</span>
                  </label>
                  <select
                    id="fb-category"
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    disabled={submitting}
                    className="mt-1.5 w-full rounded-xl border border-slate-300 bg-slate-50/70 px-3.5 py-2.5 text-sm text-slate-900 outline-none transition focus:border-[#394eff] focus:bg-white focus:ring-2 focus:ring-[#394eff]/15 disabled:opacity-60"
                  >
                    {CATEGORIES.map((c) => (
                      <option key={c.value} value={c.value}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <span className="block text-xs font-semibold text-slate-800">
                    Overall Experience <span className="font-normal text-slate-400">(optional)</span>
                  </span>
                  <div className="mt-2 flex items-center gap-1.5" role="radiogroup" aria-label="Rating">
                    {[1, 2, 3, 4, 5].map((star) => (
                      <button
                        key={star}
                        type="button"
                        onClick={() => setRating(rating === star ? 0 : star)}
                        aria-label={`${star} out of 5 stars`}
                        aria-pressed={rating === star}
                        className="rounded-lg p-1 transition hover:bg-indigo-50 cursor-pointer"
                      >
                        <Star
                          className={`h-6 w-6 transition ${
                            star <= rating
                              ? 'fill-amber-400 text-amber-400'
                              : 'text-slate-300 hover:text-amber-300'
                          }`}
                        />
                      </button>
                    ))}
                    {rating > 0 && (
                      <span className="ml-2 font-mono text-xs text-slate-500">{rating}/5</span>
                    )}
                  </div>
                </div>
              </div>

              <div>
                <label htmlFor="fb-subject" className="block text-xs font-semibold text-slate-800">
                  Subject <span className="text-rose-500">*</span>
                </label>
                <input
                  id="fb-subject"
                  type="text"
                  required
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  disabled={submitting}
                  maxLength={120}
                  placeholder="Brief summary of your feedback"
                  className="mt-1.5 w-full rounded-xl border border-slate-300 bg-slate-50/70 px-3.5 py-2.5 text-sm text-slate-900 placeholder-slate-400 outline-none transition focus:border-[#394eff] focus:bg-white focus:ring-2 focus:ring-[#394eff]/15 disabled:opacity-60"
                />
              </div>

              <div>
                <label htmlFor="fb-repo" className="block text-xs font-semibold text-slate-800">
                  Repository URL <span className="font-normal text-slate-400">(optional)</span>
                </label>
                <input
                  id="fb-repo"
                  type="url"
                  value={repositoryUrl}
                  onChange={(e) => setRepositoryUrl(e.target.value)}
                  disabled={submitting}
                  maxLength={300}
                  placeholder="https://github.com/owner/repository"
                  className="mt-1.5 w-full rounded-xl border border-slate-300 bg-slate-50/70 px-3.5 py-2.5 font-mono text-xs text-slate-900 placeholder-slate-400 outline-none transition focus:border-[#394eff] focus:bg-white focus:ring-2 focus:ring-[#394eff]/15 disabled:opacity-60"
                />
              </div>

              <div>
                <label htmlFor="fb-message" className="block text-xs font-semibold text-slate-800">
                  Detailed Feedback <span className="text-rose-500">*</span>
                </label>
                <textarea
                  id="fb-message"
                  required
                  rows={5}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  disabled={submitting}
                  maxLength={4000}
                  placeholder="Describe what worked well, what went wrong, expected behavior, or what feature/language you would like added..."
                  className="mt-1.5 w-full rounded-xl border border-slate-300 bg-slate-50/70 px-3.5 py-2.5 text-sm text-slate-900 placeholder-slate-400 outline-none transition focus:border-[#394eff] focus:bg-white focus:ring-2 focus:ring-[#394eff]/15 disabled:opacity-60"
                />
                <div className="mt-1 flex justify-between font-mono text-[10px] text-slate-400">
                  <span>Your email is only used to follow up on this feedback.</span>
                  <span>{message.length} / 4000</span>
                </div>
              </div>

              {errorMsg && (
                <div className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-700">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                  <span>{errorMsg}</span>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-end gap-3 border-t border-slate-100 pt-5">
                <button
                  type="button"
                  onClick={() => onNavigate('landing')}
                  disabled={submitting}
                  className="rounded-full border border-slate-300 bg-white px-5 py-2.5 text-xs font-semibold text-slate-700 transition hover:border-slate-500 hover:text-slate-950 disabled:opacity-60 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="aevryn-btn-blue inline-flex items-center gap-2 rounded-full px-6 py-2.5 text-xs font-semibold text-white transition disabled:opacity-60 cursor-pointer"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Sending...
                    </>
                  ) : (
                    <>
                      <Send className="h-3.5 w-3.5" />
                      Submit Feedback
                    </>
                  )}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
