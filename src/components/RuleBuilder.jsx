import { useState } from "react";
import { Backtest } from "../lib/engines.js";
import { deleteRule, log, saveRule, toast, useStore } from "../store.js";

export const NEW_BLOCK = {
  rsi: { kind: "rsi", period: 14, op: "below", value: 30 },
  price_vs_ma: { kind: "price_vs_ma", period: 50, op: "above", ma: "ema" },
  ma_cross: { kind: "ma_cross", fast: 12, slow: 26, op: "above" },
  change: { kind: "change", lookback: 24, op: "below", value: -5 },
  take_profit: { kind: "take_profit", value: 5 },
  stop_loss: { kind: "stop_loss", value: 3 },
};
const ADD_LABELS = {
  rsi: "RSI is high or low",
  price_vs_ma: "Price vs its average",
  ma_cross: "Fast vs slow average",
  change: "Price moved a lot",
  take_profit: "Take profit",
  stop_loss: "Stop loss",
};

export const DEFAULT_RULE = {
  buy: [{ ...NEW_BLOCK.rsi }],
  sell: [{ kind: "rsi", period: 14, op: "above", value: 55 }, { ...NEW_BLOCK.stop_loss }],
};

/** Returns "" when the rule is valid, else a plain-words problem. */
export function ruleProblem(rule) {
  try {
    Backtest.validateCustomRule(rule);
    return "";
  } catch (error) {
    return error.message;
  }
}

function Num({ value, onChange, label, step = 1, width = 5 }) {
  return <input className="block-num" type="number" step={step} value={value} aria-label={label} style={{ width: `${width}ch` }} onChange={(event) => onChange(event.target.value === "" ? "" : Number(event.target.value))} />;
}
function Op({ value, onChange, label }) {
  return (
    <select className="block-op" value={value} aria-label={label} onChange={(event) => onChange(event.target.value)}>
      <option value="above">above</option>
      <option value="below">below</option>
    </select>
  );
}

function BlockSentence({ block, set }) {
  switch (block.kind) {
    case "rsi":
      return <>RSI over <Num value={block.period} onChange={(v) => set({ period: v })} label="RSI length in candles" width={4} /> candles is <Op value={block.op} onChange={(v) => set({ op: v })} label="Above or below" /> <Num value={block.value} onChange={(v) => set({ value: v })} label="RSI level" width={4} /></>;
    case "price_vs_ma":
      return <>Price is <Op value={block.op} onChange={(v) => set({ op: v })} label="Above or below" /> its <Num value={block.period} onChange={(v) => set({ period: v })} label="Average length in candles" width={4} />-candle
        <select className="block-op" value={block.ma} aria-label="Average type" onChange={(event) => set({ ma: event.target.value })}><option value="ema">fast-reacting (EMA)</option><option value="sma">simple (SMA)</option></select> average</>;
    case "ma_cross":
      return <>The <Num value={block.fast} onChange={(v) => set({ fast: v })} label="Fast average length" width={4} />-candle average is <Op value={block.op} onChange={(v) => set({ op: v })} label="Above or below" /> the <Num value={block.slow} onChange={(v) => set({ slow: v })} label="Slow average length" width={4} />-candle average</>;
    case "change":
      return <>Price change over the last <Num value={block.lookback} onChange={(v) => set({ lookback: v })} label="Number of candles" width={4} /> candles is <Op value={block.op} onChange={(v) => set({ op: v })} label="Above or below" /> <Num value={block.value} onChange={(v) => set({ value: v })} label="Percent change" step={0.5} width={5} />%</>;
    case "take_profit":
      return <>Price is up <Num value={block.value} onChange={(v) => set({ value: v })} label="Take profit percent" step={0.5} width={5} />% from where I bought</>;
    case "stop_loss":
      return <>Price is down <Num value={block.value} onChange={(v) => set({ value: v })} label="Stop loss percent" step={0.5} width={5} />% from where I bought</>;
    default:
      return null;
  }
}

function Side({ side, rule, onChange }) {
  const blocks = rule[side];
  const update = (index, patch) => onChange({ ...rule, [side]: blocks.map((block, i) => (i === index ? { ...block, ...patch } : block)) });
  const remove = (index) => onChange({ ...rule, [side]: blocks.filter((_, i) => i !== index) });
  const add = (kind) => kind && onChange({ ...rule, [side]: [...blocks, { ...NEW_BLOCK[kind] }] });
  const kinds = Object.keys(NEW_BLOCK).filter((kind) => side === "sell" || !Backtest.blocks[kind].sellOnly);
  return (
    <div className={`rule-side rule-${side}`}>
      <h3>{side === "buy" ? "Buy when ALL of these are true" : "Sell when ANY of these is true"}</h3>
      <ul className="block-list">
        {blocks.map((block, index) => (
          <li key={`${side}-${index}`} className="block">
            <span className="block-text"><BlockSentence block={block} set={(patch) => update(index, patch)} /></span>
            <button className="block-remove" onClick={() => remove(index)} aria-label="Remove this block" title="Remove">×</button>
          </li>
        ))}
      </ul>
      {blocks.length < 6 && (
        <select className="block-add" value="" onChange={(event) => add(event.target.value)} aria-label={`Add a ${side} block`}>
          <option value="">+ Add a {side} block…</option>
          {kinds.map((kind) => <option key={kind} value={kind}>{ADD_LABELS[kind]}</option>)}
        </select>
      )}
    </div>
  );
}

/** Snap-together rule editor: buy blocks (all true) and sell blocks (any true). */
export default function RuleBuilder({ rule, onChange }) {
  const problem = ruleProblem(rule);
  const saved = useStore((state) => state.rules).filter((item) => !item.deleted);
  const [name, setName] = useState("");
  const [editingId, setEditingId] = useState(null);
  const load = (item) => {
    onChange(item.params);
    setName(item.name);
    setEditingId(item.id);
  };
  const save = () => {
    try {
      const stored = saveRule({ id: editingId, name, params: Backtest.validateCustomRule(rule) });
      setEditingId(stored.id);
      toast(`Saved "${stored.name}". It's in your rules on every signed-in device.`, { mood: "proud" });
      log("test", `Saved rule "${stored.name}"`);
    } catch (error) {
      toast(error.message, { error: true });
    }
  };
  const copyForBot = async () => {
    const snippet = JSON.stringify({ rule: "custom", params: Backtest.validateCustomRule(rule) }, null, 2);
    try {
      await navigator.clipboard.writeText(`"strategy": ${snippet}`);
      toast("Copied! Paste it over the \"strategy\" line in bot/config.json.", { mood: "proud" });
    } catch {
      toast("Your browser blocked copying. Select the rule text and copy it by hand.", { error: true });
    }
  };
  return (
    <div className="rule-builder">
      {saved.length > 0 && (
        <div className="saved-rules" aria-label="My saved rules">
          <span>My rules:</span>
          {saved.map((item) => (
            <span key={item.id} className={`saved-rule ${item.id === editingId ? "is-active" : ""}`}>
              <button type="button" onClick={() => load(item)}>{item.name}</button>
              <button type="button" className="saved-rule-x" aria-label={`Delete ${item.name}`} onClick={() => {
                if (!window.confirm(`Delete the rule "${item.name}"?`)) return;
                deleteRule(item.id);
                if (item.id === editingId) setEditingId(null);
              }}>×</button>
            </span>
          ))}
        </div>
      )}
      <Side side="buy" rule={rule} onChange={onChange} />
      <Side side="sell" rule={rule} onChange={onChange} />
      <div className="rule-foot">
        {problem ? <p className="warn" role="alert">{problem}</p> : <p className="hint">Rules only look at finished candles, never the future. Numbers are counted in candles of the size you pick below.</p>}
        <div className="rule-actions">
          <input className="rule-name" value={name} maxLength={40} onChange={(event) => setName(event.target.value)} placeholder="Name this rule" aria-label="Rule name" />
          <button className="btn" type="button" onClick={save} disabled={Boolean(problem) || !name.trim()}>{editingId ? "Save changes" : "Save rule"}</button>
          <button className="btn btn-ghost" type="button" onClick={copyForBot} disabled={Boolean(problem)}>Copy for Mikuro Bot</button>
        </div>
      </div>
    </div>
  );
}
