---
name: TOPSIDE
description: 흰 바탕의 손그림 챔피언 노트
colors:
  bg: "#fff"
  teal: "#176e68"
  teal-hover: "#105c57"
  khaki: "#697247"
  text: "#263c39"
  muted: "#68736c"
  champion-name: "#676e6b"
  line: "#dce3dd"
  field-line: "#bbc8be"
  positive-soft: "#52796b"
  negative: "#b1424d"
  negative-soft: "#9c666a"
  unknown: "#71765d"
  secondary-text: "#4e603f"
  secondary-line: "#8a9674"
  subtle-text: "#55615b"
  subtle-line: "#c5cec7"
  hover-ground: "#f1f6f2"
  secondary-hover-ground: "#f5f6ef"
typography:
  display:
    fontFamily: 'Gaegu, "Malgun Gothic", sans-serif'
    fontSize: "76px"
    fontWeight: 700
    lineHeight: 1.07
    letterSpacing: "-0.03em"
  headline:
    fontFamily: '"Segoe UI", "Malgun Gothic", Arial, sans-serif'
    fontSize: "33px"
    fontWeight: 650
    lineHeight: 1.35
    letterSpacing: "-0.035em"
  title:
    fontFamily: '"Segoe UI", "Malgun Gothic", Arial, sans-serif'
    fontSize: "19px"
    fontWeight: 650
    lineHeight: 1.6
    letterSpacing: "-0.025em"
  body:
    fontFamily: '"Segoe UI", "Malgun Gothic", Arial, sans-serif'
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.6
  label:
    fontFamily: '"Segoe UI", "Malgun Gothic", Arial, sans-serif'
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.6
rounded:
  button: "8px 12px 9px 13px / 12px 8px 13px 8px"
  choice: "7px 9px 8px 6px"
  dropzone: "13px 9px 15px 10px"
  portrait: "8px"
  chip: "6px"
  field: "10px"
  panel: "13px"
  dialog: "17px"
spacing:
  "8": "8px"
  "12": "12px"
  "16": "16px"
  "20": "20px"
  "22": "22px"
  "24": "24px"
components:
  button-primary:
    backgroundColor: "{colors.teal}"
    textColor: "{colors.bg}"
    rounded: "{rounded.button}"
    padding: "11px 20px"
  button-primary-hover:
    backgroundColor: "{colors.teal-hover}"
  button-secondary:
    backgroundColor: "{colors.bg}"
    textColor: "{colors.secondary-text}"
    rounded: "{rounded.button}"
    padding: "11px 20px"
  button-secondary-hover:
    backgroundColor: "{colors.secondary-hover-ground}"
  button-subtle:
    backgroundColor: "{colors.bg}"
    textColor: "{colors.subtle-text}"
    rounded: "{rounded.button}"
    padding: "11px 20px"
  field:
    backgroundColor: "{colors.bg}"
    textColor: "{colors.text}"
    rounded: "{rounded.field}"
    padding: "11px 13px"
    typography: "{typography.label}"
  search:
    backgroundColor: "{colors.bg}"
    textColor: "{colors.text}"
    rounded: "{rounded.portrait}"
    padding: "0 14px"
    width: "350px"
  badge:
    backgroundColor: "{colors.bg}"
    rounded: "{rounded.chip}"
    padding: "3px 7px"
  panel:
    backgroundColor: "{colors.bg}"
    textColor: "{colors.text}"
    rounded: "{rounded.panel}"
    padding: "25px"
  recommendation-card:
    backgroundColor: "{colors.bg}"
    textColor: "{colors.text}"
    rounded: "{rounded.panel}"
    padding: "22px"
  rank-choice:
    backgroundColor: "{colors.bg}"
    rounded: "{rounded.choice}"
    padding: "9px 7px"
  workbench-nav-item:
    backgroundColor: "{colors.bg}"
    padding: "9px 0 14px"
---

# Design System: TOPSIDE

## Overview

**Creative North Star: "흰 바탕의 손그림 챔피언 노트"**

TOPSIDE feels like a personal champion notebook: white pages, deep teal ink, quiet khaki annotations, and deliberately imperfect handwriting. The existing rough Poppy drawing supplies the first screen's human character; it is a softly faded background rather than a new polished illustration.

Functional analysis stays clear and restrained. Handwriting and asymmetric button contours give the interface a recognizable voice while readable system text, gray champion names, portrait grids, thin rules, and explicit evidence labels support comparison. The four-step workflow and opening composition belong to the current surface; they are not restrictions on every future page.

**Key Characteristics:**
- White page and component grounds.
- Teal actions with restrained khaki secondary emphasis.
- Rough display lettering paired with clear Korean UI text.
- Slightly irregular controls and consistent inline SVG icons.
- Evidence states and practice choices remain visibly distinct.

## Colors

The palette combines teal ink and muted khaki on pure white, with separate semantic colors for matchup evidence.

### Primary
- **Deep teal** (`teal`): primary actions, current steps, selected controls, links, and strong favorable evidence. `teal-hover` darkens filled actions on hover.

### Secondary
- **Notebook khaki** (`khaki`): secondary emphasis, counts, neutral group headings, and small annotations. Secondary outlined controls use their own quieter text and border tokens.

### Neutral
- **White ground** (`bg`): every page, panel, field, and card.
- **Deep green-gray text** (`text`): readable headings and functional copy.
- **Muted gray-green** (`muted`): supporting descriptions and dataset context.
- **Champion gray** (`champion-name`): portrait-grid names, including selected champions.
- **Pale green-gray line** (`line`): section dividers, panel boundaries, and tables. Fields use `field-line` for a stronger edge.
- **Quiet olive-gray** (`unknown`): unknown badges; the accompanying text carries the evidence meaning.

Favorable evidence uses teal and `positive-soft`; unfavorable evidence uses `negative` and `negative-soft`. These are semantic exceptions to the main teal/khaki palette. LOL.PS tier badges retain the original source SVG designs and colors; those source colors are not general interface accents.

**The White Page Rule.** Keep the page ground white. At the user’s request, the practice banner uses deep teal, recommendation cards use pale green/blue/khaki, and matchup groups, chips, and numerical cells use green/red fills. Strong evidence uses higher saturation than slight evidence. Pair every semantic fill with a readable label. Champion names in analysis lists and cover targets always include portraits.

**The Evidence Label Rule.** Pair semantic color with a readable category or data-status label. An unknown opponent shown in the neutral group must retain “데이터 부족”; neutral placement does not establish a factual 50/50 matchup.

## Typography

**Display Font:** self-hosted Gaegu Bold, with Malgun Gothic and sans-serif fallbacks. The shipped font file supplies weight 700; font synthesis is disabled.

**Body Font:** Segoe UI, Malgun Gothic, Arial, sans-serif. Korean copy, champion names, tables, fields, and ordinary functional buttons use this stack.

**Character:** the handwritten brand, opening title, and first next action carry the personality. Supporting handwritten notes and numeric flourishes stay secondary. Functional headings and dense analysis remain steady and legible.

### Hierarchy
- **Display:** the frontmatter records the desktop opening title. It becomes 86px above 1450px, 73px at 1050px and below, 65px at 700px and below, and 58px at 430px and below. Small rotations and a khaki underline preserve its drawn character.
- **Headline:** the frontmatter records workflow headings. Mobile workflow headings step to 29px, then 27px. Detailed analysis headings use 31px on desktop and 26px on mobile.
- **Title:** matchup group headings use the recorded title role; other panel and recommendation headings range from 16px to 22px according to density.
- **Body:** the recorded body role is the page baseline. Opening descriptive copy uses 16px with 1.85 line height; analytical supporting copy commonly uses 12–14px.
- **Label:** ordinary controls use the recorded label role. Champion names use 13px on desktop and 11–12px in smaller grids. Small metadata must remain subordinate to names and decisions.

**The Two Voices Rule.** Keep the rough handwritten voice on identity, opening display, and brief flourishes; preserve the clear UI stack for functional reading and comparison.

## Layout

The shared header is centered within 1280px; main content is centered within 1180px, with 48px desktop side padding. The current-pool step uses the 1280px shell, with champion selection on the left and the current pool on the right in a 2:1 split above 760px. Both lists scroll independently within the available viewport; the back and next controls remain visible. Side padding becomes 32px at 1050px, 23px at 700px, and 20px at 430px. The white footer follows the page content except on the desktop pool step, where the workspace uses the available viewport.

The opening surface pairs a left-hand data form with the existing faded Poppy illustration. Its image scale and opacity respond to viewport width; the final mobile override keeps the picture aligned to the right with opacity 0.19. Preserve this first-screen asset treatment when editing that surface without prescribing it for unrelated screens.

The available roster retains six equal columns on desktop and mobile. The selected pool uses three columns in the narrower desktop pane and six columns in the compact mobile tray. At 760px and below, the roster sits above the pool with bounded list heights rather than two long sections. Portraits and gaps shrink rather than changing the column count: portrait widths progress from 74px to 62px to 45px. Desktop grid gaps are 20px vertically and 16px horizontally; the smallest grid uses 14px and 5px. Click and drag target the same current-pool state.

The summary uses five ruled matchup groups. Desktop group headings occupy a 172px column (154px at the intermediate breakpoint); mobile headings sit above their wrapped portraits. The final group row override uses 17px vertical padding. Additional opponents expand inside their group after the first eight.

Detailed analysis uses rows, white panels, and responsive recommendation cards. Recommendation columns use minimum widths of 285px, then 260px at the inherited 1180px breakpoint, and become a single column at 600px. Tables scroll inside their own containers. The white bottom action area is sticky and becomes a stacked full-width action on mobile.

Spacing clusters around the extracted scale, with room around headings and tighter repeated portrait or metric groups. Breakpoints are recorded in the sidecar; inherited detailed-panel adjustments also occur at 900px and 600px.

## Elevation & Depth

Most composition is flat: white grounds, thin dividers, and stronger selection outlines establish hierarchy. Buttons have no resting shadow. Drag targets gain a soft teal shadow; dialogs and toast messages lift above the page. The small reusable detail portrait retains an inherited soft shadow, while selection tiles use outlines rather than card elevation.

### Shadow Vocabulary
- **Drag target:** `0 5px 20px #176e6819` when a valid drop area is active.
- **Dialog:** `0 18px 60px #193f3526`, with the dimmed `#243c3559` backdrop and inherited blur.
- **Toast:** `0 6px 25px #243e331f` for transient feedback.
- **Detail portrait:** `0 2px 8px #0002` on the small reusable portrait button.

Motion is brief and tied to interaction: button state changes use 0.18s, the primary arrow moves 4px with a slight rotation over 0.22s, and portrait hover lifts the image 2px. Reduced-motion preferences disable transitions and animation. Content remains visible without animation.

## Shapes

Buttons, rank choices, and the pool drop area use the asymmetric radii recorded in the frontmatter. This is a restrained ink-like contour, supported by the inset line on primary buttons and very small rotations on hover or selection. Standard panels and fields use regular soft corners to keep analysis calm.

Portraits are square images with gently rounded corners. Selection adds a teal outline offset by 3px and a small circular SVG remove control. Current-step numbers use imperfect circular outlines. Thin solid borders separate stable regions; dashed outlines communicate available slots and drag destinations.

## Components

### Buttons

Drawn contours with clear functional text. Primary actions are teal with white text and a fine translucent inner line; secondary actions are white with khaki-green outlines; subtle actions use quiet gray-green outlines. Ordinary buttons have a 46px minimum height, and workflow actions use 51px. The opening next button is full-width, uses Gaegu, and has a 58px minimum height.

Hover slightly rotates the contour and changes the ground; the primary SVG arrow shifts forward. Focus uses a 2px teal outline offset by 4px. Disabled controls retain their label, use opacity 0.5, and show a disallowed cursor. Inline text actions are underlined; back actions use the same drawn SVG arrow reversed.

### Chips and Evidence Badges

White ground, compact rounded outline, category-colored text. Strong and slight favorable/unfavorable states use distinct semantic colors; unknown badges remain quiet and explicitly labeled. Enemy chips open the supporting matchup metrics. Imported tier badges are original LOL.PS SVGs placed at the portrait's upper-left corner, not recolored generic chips.

### Cards / Containers

Panels use a thin pale divider border, regular soft corners, and the recorded panel padding. Recommendation cards use their own recorded padding, a portrait/name heading, three aligned metrics, a coverage progress bar, and an explicit action to add a practice candidate. Their rank numerals may carry a small handwritten flourish. On mobile the card padding is 20px and panel padding is 19px vertically by 17px horizontally.

### Inputs / Fields

White fields with a clear gray-green edge and regular rounded corners. Standard fields have a 43px minimum height. Search is a unified outlined container with an inline SVG magnifier and borderless inner input; its focus outline surrounds the full container. Rank options use native radio inputs, visually expressed as asymmetric outlined choices; the selected choice gains a 2px teal border and a small rotation. Checkboxes retain native semantics and teal accent color.

### Navigation

Four compact numbered steps show progress. The current step fills teal and uses `aria-current="step"`; completed steps use khaki outlines. Mobile keeps every step number while hiding the labels of noncurrent steps. Explicit previous buttons appear after the opening step.

The detailed workbench uses a horizontally scrollable text navigation row. The current page is teal, bold, and underlined by a 2px bottom border, with `aria-current="page"`. Settings and action icons are consistent inline SVGs, with accessible names on icon-only controls.

### Champion Selection and Matchup Summary

Selection keeps readable gray names below portraits, with a selected outline and removable state. Preserve the six-column roster and reserved current-pool drop area on this surface. Summary portraits open opponent evidence, and the five groups preserve their labels and status notes. Unknown, mirror, and manually excluded cases retain their own explanations.

**The Practice Is Separate Rule.** Keep the current champion pool and selected practice candidates distinct. Adding a practice candidate can preview remaining weaknesses; only the explicit commit action adds that candidate to the current pool.

## Do's and Don'ts

### Do:
- **Do** keep page and component grounds white and use teal actions with restrained khaki emphasis.
- **Do** preserve the existing rough Poppy illustration and faded treatment on the opening surface.
- **Do** pair rough display lettering and asymmetric action contours with readable functional UI text.
- **Do** keep champion names gray and preserve six-column selection on both desktop and mobile.
- **Do** use inline SVG icons and preserve the original LOL.PS tier badge designs and colors.
- **Do** label data-insufficient neutral entries and keep practice candidates distinct from the current pool.
- **Do** preserve visible keyboard focus and reduced-motion support.

### Don't:
- **Don't** infer a verified even matchup or successful coverage from an unknown evidence state.
- **Don't** silently add a practice candidate to the current champion pool.
- **Don't** expand source-specific tier badge colors into the global interface palette.
- **Don't** replace clear analytical copy and champion labels with handwritten display lettering.
- **Don't** turn the current opening composition or four-step surface strategy into a ban on other future layouts.
