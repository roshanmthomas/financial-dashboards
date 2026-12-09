"use client";
import { Layer, Rectangle, ResponsiveContainer, Sankey, Tooltip } from "recharts";
import { inr, inrCompact } from "@/lib/format";
import { INK, NEG, OTHER, SERIES } from ".";

export type FlowRow = { key: string; label: string; group: string; amount: number; note?: string | null };

export const GROUP_COLORS: Record<string, string> = {
  Income: SERIES[0],
  People: SERIES[4],
  Savings: SERIES[5],
  Spending: SERIES[1],
  Investing: SERIES[3],
  "Debt repaid": SERIES[2],
  "Debt cost": NEG,
  Leaks: NEG,
  Insurance: SERIES[6],
  Unexplained: OTHER,
  Kept: INK,
  Commitments: SERIES[7],
};
export const colorOf = (group: string) => GROUP_COLORS[group] ?? OTHER;

type Node = { name: string; color: string; value?: number; side: "l" | "m" | "r" };

/** Money in (left) → this month (middle) → where it went (right). */
export function MoneySankey({ sources, uses, height = 420, maxUses = 10, compact = false }: { sources: FlowRow[]; uses: FlowRow[]; height?: number; maxUses?: number; compact?: boolean }) {
  // Bands too thin to label are folded into "Everything else" (the list below has them all).
  const total = uses.reduce((s, u) => s + u.amount, 0);
  const big = uses.filter((u) => u.amount >= total * 0.025);
  const top = big.slice(0, maxUses);
  const rest = total - top.reduce((s, u) => s + u.amount, 0);
  const right: FlowRow[] = rest > 0 ? [...top, { key: "rest", label: "Everything else", group: "Spending", amount: rest }] : top;
  const nodes: Node[] = [
    ...sources.map((s) => ({ name: s.label, color: colorOf(s.group), side: "l" as const })),
    { name: "This month", color: INK, side: "m" as const },
    ...right.map((u) => ({ name: u.label, color: colorOf(u.group), side: "r" as const })),
  ];
  const hub = sources.length;
  const links = [
    ...sources.map((s, i) => ({ source: i, target: hub, value: s.amount })),
    ...right.map((u, i) => ({ source: hub, target: hub + 1 + i, value: u.amount })),
  ].filter((l) => l.value > 0);
  if (!links.length) return null;

  const NodeShape = (props: { x: number; y: number; width: number; height: number; index: number; payload: Node & { value: number } }) => {
    const { x, y, width, height: h, payload } = props;
    const left = payload.side === "l";
    const mid = payload.side === "m";
    const tx = left ? x - 8 : x + width + 8;
    const anchor = left ? "end" : "start";
    const fs = compact ? 10.5 : 12;
    return (
      <Layer>
        <Rectangle x={x} y={y} width={width} height={Math.max(h, 2)} fill={payload.color} fillOpacity={0.95} radius={2} />
        {!mid && (left || h >= (compact ? 9 : 6)) && (
          <text x={tx} y={y + h / 2} textAnchor={anchor} dominantBaseline="middle" fontSize={fs} fill="var(--text)">
            <tspan fontWeight={600} dy={compact ? -6 : 0}>{payload.name.length > (compact ? 14 : 30) ? `${payload.name.slice(0, compact ? 13 : 29)}…` : payload.name}</tspan>
            {compact ? (
              <tspan x={tx} dy={13} fill="var(--text-muted)">{inrCompact(payload.value)}</tspan>
            ) : (
              <tspan dx={6} fill="var(--text-muted)">{inrCompact(payload.value)}</tspan>
            )}
          </text>
        )}
        {mid && (
          <text x={x + width / 2} y={y - 8} textAnchor="middle" fontSize={fs} fontWeight={700} fill={INK}>
            {inrCompact(payload.value)}
          </text>
        )}
      </Layer>
    );
  };
  const LinkShape = (props: { sourceX: number; targetX: number; sourceY: number; targetY: number; sourceControlX: number; targetControlX: number; linkWidth: number; index: number; payload: { source: Node; target: Node } }) => {
    const { sourceX, targetX, sourceY, targetY, sourceControlX, targetControlX, linkWidth, payload } = props;
    const color = payload.target.side === "r" ? payload.target.color : payload.source.color;
    return (
      <path
        d={`M${sourceX},${sourceY} C${sourceControlX},${sourceY} ${targetControlX},${targetY} ${targetX},${targetY}`}
        fill="none"
        stroke={color}
        strokeOpacity={0.28}
        strokeWidth={Math.max(linkWidth, 1)}
      />
    );
  };
  const margin = compact ? { top: 22, right: 96, bottom: 8, left: 92 } : { top: 24, right: 230, bottom: 10, left: 200 };
  return (
    <div className="chart-box sankey-box" style={{ height }}>
      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
        <Sankey
          data={{ nodes, links }}
          node={NodeShape as never}
          link={LinkShape as never}
          nodePadding={compact ? 16 : 14}
          nodeWidth={compact ? 8 : 12}
          margin={margin}
          iterations={0}
          sort={false}
        >
          <Tooltip
            content={({ payload }) => {
              const p = payload?.[0]?.payload as { source?: Node; target?: Node; value?: number; name?: string; payload?: { source?: Node; target?: Node; value?: number } } | undefined;
              if (!p) return null;
              const link = p.payload && p.payload.source ? p.payload : p.source ? p : null;
              return (
                <div className="chart-tooltip">
                  <div className="t-title">{link ? `${link.source!.name} → ${link.target!.name}` : p.name}</div>
                  <div className="num"><b>{inr(link ? link.value : p.value)}</b></div>
                </div>
              );
            }}
          />
        </Sankey>
      </ResponsiveContainer>
    </div>
  );
}
