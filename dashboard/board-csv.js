// Export in the screen's order. The builder also uses this for the default board.csv.
function boardCsv(rows, deposit, share, outcome) {
  const header = 'rank,slug,name,chain,category,tvl_usd,change_7d_pct,age_days,p_token,launch_usd,implied_usd,rank_low,rank_high,implied_low_usd,implied_high_usd,deposit_usd,drop_share,verdict,net_usd,net_per_hour_usd,hold_days,steps';
  function field(value) {
    if (typeof value !== 'string') return value ?? '';
    const text = /^[\s]*[=+@-]/.test(value) ? "'" + value : value;
    return '"' + text.replaceAll('"', '""') + '"';
  }
  const lines = rows.map(r => [r.rank, r.slug, r.name, r.primary_chain, r.category, r.tvl_usd, r.change_7d, r.age_days,
    r.p_token, r.launch_value_usd, r.implied_value_usd, r.rank_lo, r.rank_hi, r.low_value_usd, r.high_value_usd,
    deposit, share, ...outcome(r), r.hold_days, r.farm_steps.length].map(field).join(','));
  return [header, ...lines, ''].join('\n');
}

if (typeof module !== 'undefined') module.exports = boardCsv;
