'use client';
import { useState } from 'react';
import { LogOut } from 'lucide-react';
import { Sheet } from '@/components/ui/Sheet';
import { Switch } from '@/components/ui/Switch';
import { pushSupported, usePush } from '@/lib/push';
import type { SessionUser } from '@/lib/store/orders';

interface Props {
  open: boolean;
  user: SessionUser;
  onClose: () => void;
  onSignOut: () => void;
}

export function AccountSheet({ open, user, onClose, onSignOut }: Props) {
  const push = usePush(open);
  const [failed, setFailed] = useState(false);
  const supported = pushSupported();
  const blocked = supported && Notification.permission === 'denied';

  const toggle = async (on: boolean) => {
    setFailed(false);
    setFailed((await push.set(on)) === 'failed');
  };

  return (
    <Sheet
      open={open}
      onRequestClose={onClose}
      title={user.displayName || user.username}
      subtitle={`@${user.username}`}
      footer={
        <button type="button" onClick={onSignOut} className="btn btn-danger w-full" style={{ minHeight: 50 }}>
          <LogOut size={16} /> Sign out
        </button>
      }
    >
      <div className="flex items-center justify-between gap-4 pb-4 mb-4" style={{ borderBottom: '1px solid var(--border-subtle)' }}>
        <div className="min-w-0">
          <p id="push-label" className="text-[15px] font-semibold" style={{ color: 'var(--text-primary)' }}>Notifications</p>
          <p id="push-hint" role="status" className="text-[13px] mt-0.5" style={{ color: 'var(--text-secondary)' }}>
            {!supported
              ? 'Open the app from its Home Screen icon to use them.'
              : blocked
                ? 'Blocked in this device’s settings.'
                : failed
                  ? 'Couldn’t change it. Check your connection and try again.'
                  : 'Every package change, even with the app closed.'}
          </p>
        </div>
        <Switch
          labelledBy="push-label"
          describedBy="push-hint"
          checked={push.on && !blocked}
          disabled={!push.ready || !supported || blocked}
          onChange={(on) => void toggle(on)}
        />
      </div>
      <p className="text-sm pb-2" style={{ color: 'var(--text-secondary)' }}>
        Your orders are saved to your account and show up on every device you sign in on.
      </p>
    </Sheet>
  );
}
