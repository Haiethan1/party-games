import { useState } from 'react';
import { sendNote } from '../lib/report.js';
import { formatServerError } from '../lib/socket.js';

export function ReportProblem() {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [status, setStatus] = useState('');
  const [sending, setSending] = useState(false);
  return (
    <>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="min-h-[44px] px-2 focus-visible:outline-2 focus-visible:outline-(--pg-focus-ring)"
      >
        Report a problem
      </button>
      {open && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (!text.trim() || sending) return;
            setStatus('');
            setSending(true);
            void sendNote(text).then((result) => {
              setSending(false);
              if (result.ok) {
                setText((current) => (current === text ? '' : current));
                setStatus('Sent.');
              } else setStatus(formatServerError(result.error));
            });
          }}
          className="flex w-full flex-col gap-2 border-t border-(--pg-overlay)/20 pt-2"
        >
          <label htmlFor="problem-note">Problem note</label>
          <p id="problem-hint">
            Do not include your cards or passwords. Your note goes to the server log.
          </p>
          <textarea
            id="problem-note"
            aria-describedby="problem-hint"
            maxLength={500}
            value={text}
            onChange={(event) => setText(event.target.value)}
            className="min-h-[44px] rounded bg-(--pg-overlay)/10 px-2 text-base focus-visible:outline-2 focus-visible:outline-(--pg-focus-ring)"
          />
          <div className="flex items-center gap-2">
            <button
              type="submit"
              disabled={sending}
              className="min-h-[44px] min-w-[44px] px-3 focus-visible:outline-2 focus-visible:outline-(--pg-focus-ring)"
            >
              Send report
            </button>
            <p role="status">{status}</p>
          </div>
        </form>
      )}
    </>
  );
}
