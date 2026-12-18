# Fishing Logbook: feature ideas for the statistical angler

Desktop and Mobile already support rod-hour efficiency, matched setup comparisons,
experiments, seasonal comparisons, weather analysis and catch patterns. These
18 ideas build on that foundation. **1, 7, 11, 16 and 18 are implemented**
on Desktop and Mobile. See [how to read the reports](#how-to-read-the-reports).

## Highest-value features

1. **Tracked fishing effort and GPS heatmap** - Rank the spots and drifts
   defined in Settings by fish per tracked hour, including time without fish.
   The optional map layer shows rates across the entire tracked route.

2. **Statistical confidence intervals** - Show the uncertainty around catch
   rates and the difference between two lures. The existing confidence labels
   use thresholds for trips and hours. Pair those labels with interval
   estimates and, using a Bayesian model, the probability that one lure
   outperforms another.

3. **Similar-condition trip finder** - Enter tomorrow's forecast, lake and
   target species. Find the most comparable historical trips and summarize
   successful depths, speeds, lures and locations. Include fishless trips
   so the results reflect how often those conditions paid off.

4. **Depth and speed exposure tracking** - Record how long each rod fishes
   in each depth, speed and temperature range, including periods without a
   bite. Calculate catch rates per rod-hour for each range.

5. **Multivariable analysis** - Check whether lure colour is still associated
   with catch rate after accounting for water clarity, depth, season, location
   and fishing method.

6. **Time-to-bite analysis** - Calculate typical time to first strike, intervals
   between strikes and the probability of another strike in the next 15 minutes
   after 15, 30 or 60 minutes without action. Include fishless sessions.

7. **Statistically adjusted lure rankings** - Prevent a lure that caught three
   fish in twenty minutes from automatically outranking one that consistently
   produces across fifty trips. Use Bayesian rankings that account for limited
   evidence.

8. **Trolling pass analysis** - Automatically divide GPS tracks into individual
   passes. Compare direction, speed, turns, repeat passes and catches per
   kilometre, including unsuccessful passes.

## Advanced features

9. **Bite-window detection** - Identify feeding bursts and determine whether
   they consistently coincide with environmental changes.

10. **Environmental lag analysis** - Compare fishing success against conditions
    6, 12, 24, 48 and 72 hours earlier, including wind, pressure, rainfall,
    water temperature and upwelling.

11. **Trolling turn analytics** - Compare strikes on inside and outside rods
    during turns to investigate whether fish respond to lures slowing down
    or speeding up.

12. **Experiment planner** - Extend existing experiments with randomized lure
    placement, scheduled rod rotations, balanced exposure and estimates of
    how much additional testing is needed.

13. **Fish-loss diagnostics** - Distinguish missed strikes, pulled hooks,
    broken lines, netting failures and other losses. Compare each cause
    against hook size, lure type, leader strength and presentation.

14. **Trophy probability** - Estimate the likelihood of catching at least one
    fish above a chosen size in an hour or a trip, rather than simply counting
    large fish.

15. **Pattern stability analysis** - Identify whether a successful pattern
    holds across multiple seasons or depends on a single exceptional trip.

16. **Data-quality dashboard** - Show missing observations, incomplete rod
    exposure, unmeasured fish and questionable GPS points. Identify which
    missing fields weaken each report.

17. **Fishing forecast with backtesting** - Predict expected catches, skunk
    probability and productive time windows using your own history. Test each
    prediction against later trips using only information available beforehand.

18. **Spread optimizer** - Recommend a starting trolling spread based on
    historical performance under similar conditions. Optimize for numbers,
    size or a mix, and reserve room to test less-proven combinations.

## How to read the reports

**Start Live Trip** on Mobile defaults to recording. You can switch it off
before starting, stop or resume it on Live, or decline location permission.
Without background permission keep the app open. Pause during breaks or
transit. Keep the track when transferring the logbook to Desktop. Old trips
are not changed, and a pin alone never establishes time spent fishing.

Open **Stats → Basic Stats**. The reports use completed trips in the current
filters or expedition. Expand a table to see all rows; tap a column to sort.

- **Tracked fishing effort** ranks Settings spots (circle or polygon) on
  non-drifting trips and Settings drift polygons on drifting trips. Hours are
  elapsed fishing time, not summed rod-hours. Only the portion of each GPS leg
  inside the current boundary counts. Overlapping areas are independent, so
  do not sum them. Editing a boundary changes the historical calculation,
  not the original assignments under Trips & places. Timed landed and lost
  fish are separate. A grouped catch contributes its quantity but at most
  one positive length and weight sample. Check sample counts and hours before
  interpreting a high rate.
- **Map → Layers → Effort heatmap** is off by default. It uses the same
  tracked effort split into 0.002-degree grid cells, including water outside
  saved areas. Blue means tracked with no landed fish; untracked water is
  uncolored. Other colors represent under 1, 1 to under 3, and at least 3
  landed fish/hour. Species and catch direction narrow the numerator, not
  boat time. Very short visits can give extreme rates.
- **Lures** keeps the original catch and rate rankings. Bayesian lure rankings
  compare raw and adjusted landed fish per timed rod-hour. For `F` attributed
  fish, `H` hours and pooled scoped rate `R = sum(F) / sum(H)`, the
  Gamma-Poisson posterior mean is `(F + 5R) / (H + 10)`. This deliberately
  skeptical prior represents ten hours at half the pooled rate. Zero-catch
  deployments count; untimed rows do not. All-zero histories give zero.
- **Trolling turns** compares strikes (landed plus lost) per rod-hour and
  shows rod-minutes. GPS heading must change by 25–150 degrees, using motion
  of at least 12 metres and twice the reported positional uncertainty within
  one minute on either side. Each fix owns half of the adjoining GPS legs.
  Port is inside a left turn; starboard is inside a right turn. Only linked,
  timed side rods qualify; cheaters share the rod. Differences suggest an
  experiment, not proof of lure acceleration or a speed preference.
- **Data quality** shows flagged counts, denominators, percentages and the
  reports affected. Check fishing clocks, missing rod deployment times and
  sides, unlinked or untimed strikes, measurements, weather and GPS coverage.
  Optional observations are not validation errors.
- **Spread optimizer** uses the latest filtered trolling trip as the reference.
  Known waterbody and target must match. At least half of available checks
  must match: calendar month within one month, weather, clarity, water
  temperature within 2 °C and wind within 5 mph. Historical main lure,
  presentation and optional flasher combinations use the same adjustment as
  lure rankings. Set **Number of rods** (default 4) to any positive whole
  number in the card or expanded table. With one rod, the optimizer favors
  the best proven setup. With two or more, it reserves one slot for testing.
  Productive setups with at least three timed trips and five rod-hours form
  the core; less-proven setups fill any remaining slots. If all are established,
  the least tried remaining option fills the test slot. The optimizer never
  repeats setups just to fill the requested count. This changes the current
  recommendation, not your saved spreads.

  Choose **Optimize for** in the card or expanded table. Changing the goal
  keeps the rod count and ranks the setups again before filling the spread.

  - **Numbers** (default) favors the highest adjusted landed fish per rod-hour,
    including fishing time with no catch.
  - **Size** favors larger fish. The optimizer uses whichever measurement
    covers more distinct setups, favoring length on a tie. It compares only
    setups with that measurement on landed fish attributed to timed rods.
    One measurement on a grouped catch counts once. The adjusted average
    adds three observations at the pooled average to temper small samples.
  - **Mix** gives catch rate and size equal weight. Each adjusted value earns
    up to 50 points in proportion to the best value among eligible measured
    setups. For example, 80% of the best rate and 90% of the best size score
    85 out of 100. This is a relative score, not a catch probability.

  Size and Mix never treat missing measurements as zero. If neither length
  nor weight is available, choose Numbers or log measurements. Use the catch
  species filter to compare fish of the same species.

GPS reports clip the trip clock to the union of timed rod deployments when
available. They interpolate between fixes, never across segments, gaps over
two minutes, invalid fixes or travel above 15 mph. If extra idle time cannot
fit outside the measured track, that trip's GPS effort is withheld. A timed
strike must match recorded coverage. Quick catch and loss buttons preserve
the tap time; after a clock edit or on older records, the closest GPS position
within that minute is used, or the minute start without coordinates. A
position more than 100 metres from the route is not matched. Older routes
without a recorded UTC offset or weather time zone assume the viewing
device's local time. Small GPS errors and minute-only times limit precision.

## Recommended development order for remaining work

1. Depth and speed exposure tracking
2. Statistical confidence intervals
3. Similar-condition trip finder
4. Trolling pass analysis
5. Multivariable analysis and predictive forecasting

## Why record unsuccessful fishing effort first?

**Time spent fishing without a catch is the most important missing input.**
For example, catching 15 salmon at 60 feet and five at 80 feet makes 60 feet
look better. Accounting for the time each rod spent at each depth changes
the comparison:

| Fishing depth | Salmon caught | Rod-hours | Salmon per rod-hour |
| --- | ---: | ---: | ---: |
| 60 ft | 15 | 30 | 0.5 |
| 80 ft | 5 | 5 | 1.0 |

In this sample, **80 feet was twice as productive per rod-hour**, despite
yielding fewer fish. Recording effort makes that distinction visible. More
trips would help establish whether the advantage holds.
