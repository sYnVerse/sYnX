import { href } from 'react-router';
import { PHONE_CARRIERS } from '@synx/shared';

function TogglePill({
  checked,
  onClick,
  ariaLabel,
}: {
  checked: boolean;
  onClick: () => void;
  ariaLabel: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      onClick={onClick}
      className={`w-9 h-5 rounded-full p-0.5 transition-colors cursor-pointer focus:outline-none relative shrink-0
        ${checked ? 'bg-themeAccentFrom' : 'bg-slate-800'}`}
    >
      <div
        className={`w-4 h-4 bg-white rounded-full transition-transform duration-200
        ${checked ? 'translate-x-4' : 'translate-x-0'}`}
      />
    </button>
  );
}

function SmsChannelRow({
  smsEnabled,
  setSmsEnabled,
  phoneInput,
  setPhoneInput,
  phoneCarrier,
  setPhoneCarrier,
}: {
  smsEnabled: boolean;
  setSmsEnabled: (enabled: boolean) => void;
  phoneInput: string;
  setPhoneInput: (phone: string) => void;
  phoneCarrier: string;
  setPhoneCarrier: (carrier: string) => void;
}) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="font-semibold text-slate-300">SMS Notifications</p>
          <p className="text-[10px] text-slate-500">Receive text alerts</p>
        </div>
        <TogglePill
          checked={smsEnabled}
          onClick={() => setSmsEnabled(!smsEnabled)}
          ariaLabel="SMS Notifications"
        />
      </div>
      {smsEnabled && (
        <div className="flex flex-col gap-2">
          <div className="flex rounded-lg bg-slate-950 border border-white/[0.08] overflow-hidden focus-within:ring-1 focus-within:ring-themeAccentRing/50">
            <span className="bg-white/[0.04] text-slate-400 px-3 py-2 text-xs border-r border-white/[0.08] select-none flex items-center">
              +1
            </span>
            <input
              type="tel"
              placeholder="10-digit number"
              value={phoneInput}
              onChange={(e) => setPhoneInput(e.target.value.replace(/\D/g, '').substring(0, 10))}
              className="w-full text-xs bg-transparent text-slate-350 px-3 py-2 focus:outline-none"
              required
              pattern="[0-9]{10}"
              maxLength={10}
            />
          </div>
          <select
            value={phoneCarrier}
            onChange={(e) => setPhoneCarrier(e.target.value)}
            className="w-full rounded-lg bg-slate-950 border border-white/[0.08] text-slate-400 text-xs px-3 py-2 focus:outline-none focus:ring-1 focus:ring-themeAccentRing/50 appearance-none bg-slate-955"
          >
            <option
              value=""
              className="bg-slate-900 text-slate-100"
              style={{ backgroundColor: '#0f172a', color: '#f8fafc' }}
            >
              -- Mobile Carrier (Optional / Twilio) --
            </option>
            {PHONE_CARRIERS.map((carrier) => (
              <option
                key={carrier.id}
                value={carrier.id}
                className="bg-slate-900 text-slate-100"
                style={{ backgroundColor: '#0f172a', color: '#f8fafc' }}
              >
                {carrier.label}
              </option>
            ))}
          </select>
        </div>
      )}
    </div>
  );
}

function DiscordChannelRow({
  discordEnabled,
  setDiscordEnabled,
  discordInput,
  setDiscordInput,
}: {
  discordEnabled: boolean;
  setDiscordEnabled: (enabled: boolean) => void;
  discordInput: string;
  setDiscordInput: (url: string) => void;
}) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="font-semibold text-slate-300">Discord Webhook</p>
          <p className="text-[10px] text-slate-500">Alert in your Discord channel</p>
        </div>
        <TogglePill
          checked={discordEnabled}
          onClick={() => setDiscordEnabled(!discordEnabled)}
          ariaLabel="Discord Webhook"
        />
      </div>
      {discordEnabled && (
        <input
          type="url"
          placeholder="https://discord.com/api/webhooks/..."
          value={discordInput}
          onChange={(e) => setDiscordInput(e.target.value)}
          className="w-full text-xs rounded-lg bg-slate-950 border border-white/[0.08] text-slate-355 px-3 py-2 focus:outline-none focus:ring-1 focus:ring-themeAccentRing/50"
        />
      )}
    </div>
  );
}

export interface NotificationsSettingsSectionProps {
  isLoggedIn: boolean;
  email: string;
  emailEnabled: boolean;
  setEmailEnabled: (enabled: boolean) => void;
  smsEnabled: boolean;
  setSmsEnabled: (enabled: boolean) => void;
  phoneInput: string;
  setPhoneInput: (phone: string) => void;
  phoneCarrier: string;
  setPhoneCarrier: (carrier: string) => void;
  discordEnabled: boolean;
  setDiscordEnabled: (enabled: boolean) => void;
  discordInput: string;
  setDiscordInput: (url: string) => void;
  handleSaveSettings: () => boolean;
}

export function NotificationsSettingsSection(props: NotificationsSettingsSectionProps) {
  return (
    <div data-testid="settings-section-notifications">
      <h4 className="text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-2">
        Notification Channels
      </h4>
      {!props.isLoggedIn ? (
        <div className="bg-white/[0.02] border border-white/[0.04] rounded-xl p-4 flex flex-col items-center gap-2 text-xs text-center">
          <span className="text-[9px] bg-slate-800 text-slate-400 font-bold px-2 py-0.5 rounded uppercase tracking-wider select-none">
            Sign In Required
          </span>
          <p className="text-slate-400 text-xs">
            Sign in to configure Email, SMS, and Discord task notifications.
          </p>
          <a
            href={href('/login')}
            className="mt-1 inline-block text-xs font-semibold text-white bg-themeAccentFrom hover:bg-themeAccentTo rounded-xl px-4 py-2 transition-all shadow-md active:scale-[0.98]"
          >
            Sign In
          </a>
        </div>
      ) : (
        <div className="bg-white/[0.02] border border-white/[0.04] rounded-xl p-4 flex flex-col gap-4 text-xs">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="font-semibold text-slate-300">Email Notifications</p>
              <p className="text-[10px] text-slate-500">Receive alerts at {props.email}</p>
            </div>
            <TogglePill
              checked={props.emailEnabled}
              onClick={() => props.setEmailEnabled(!props.emailEnabled)}
              ariaLabel="Email Notifications"
            />
          </div>
          <hr className="border-white/[0.04]" />
          <SmsChannelRow
            smsEnabled={props.smsEnabled}
            setSmsEnabled={props.setSmsEnabled}
            phoneInput={props.phoneInput}
            setPhoneInput={props.setPhoneInput}
            phoneCarrier={props.phoneCarrier}
            setPhoneCarrier={props.setPhoneCarrier}
          />
          <hr className="border-white/[0.04]" />
          <DiscordChannelRow
            discordEnabled={props.discordEnabled}
            setDiscordEnabled={props.setDiscordEnabled}
            discordInput={props.discordInput}
            setDiscordInput={props.setDiscordInput}
          />
          <button
            type="button"
            onClick={props.handleSaveSettings}
            className="w-full mt-2 text-center text-xs font-semibold text-white bg-themeAccentFrom hover:bg-themeAccentTo rounded-xl py-2.5 transition-all cursor-pointer shadow-md active:scale-[0.98]"
          >
            Save Preferences
          </button>
        </div>
      )}
    </div>
  );
}
