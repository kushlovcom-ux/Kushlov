'use client';
import { useState } from 'react';
import { business } from '@/lib/business';
import { Button } from '@/components/ui/button';
export function SupportEmail() {
  const [opened, setOpened] = useState(false);
  const style =
    'mt-2 block w-full rounded-xl border border-white/20 bg-background px-4 py-3 text-white focus:border-brand-pink';
  return (
    <form
      id="message"
      className="space-y-4 rounded-2xl border border-white/15 p-5"
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const topic = String(data.get('topic'));
        const body = String(data.get('message')).trim();
        if (!body) return;
        window.location.href =
          'mailto:' +
          business.email +
          '?subject=' +
          encodeURIComponent('Kushlov – ' + topic) +
          '&body=' +
          encodeURIComponent(body);
        setOpened(true);
      }}
    >
      <h2 className="text-xl font-semibold text-white">Email support</h2>
      <label className="block">
        Topic
        <select name="topic" className={style}>
          {[
            'General question',
            'Payment or refund',
            'Account access',
            'Safety report',
            'Privacy or grievance',
            'Delete my account',
            'Hosting',
          ].map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
      </label>
      <label className="block">
        Message
        <textarea
          name="message"
          required
          minLength={5}
          maxLength={800}
          rows={4}
          className={style}
          placeholder="Tell us what happened. Never include passwords, OTPs or card details."
        />
      </label>
      <Button type="submit">Open email draft</Button>
      <p className="text-sm" role="status">
        {opened
          ? 'Send the draft in your email app. If it didn’t open, copy your message and email '
          : 'Your email app will open a draft addressed to '}
        {business.email}.
      </p>
    </form>
  );
}
