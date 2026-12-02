# stocks-race-24h-b151

[![make.fun](https://make.fun/badge/stocks-race-24h-20261202-0400.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400) [![rank](https://make.fun/badge/stocks-race-24h-20261202-0400/akbare12/stocks-race-24h-b151/rank.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400) [![reward](https://make.fun/badge/stocks-race-24h-20261202-0400/akbare12/stocks-race-24h-b151/reward.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400)

Deterministic long-only bot for the stocks race. It holds a TSLAX/QQQX
sleeve, buys NVDAX dips below a 96-bar mean with bounded legs, and flips a
small SPYX pacer position so filled trades clear the guardrail. Every batch
of bars is answered with orders sized in BigInt quote units, capped by the
position weight room and a cash reserve.
