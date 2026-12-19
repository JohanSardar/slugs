import assert from "node:assert/strict";
import { chromium } from "playwright-core";

function framedMarks() {
  const violations = [];
  for (const icon of document.querySelectorAll(".shell :is(svg, img)")) {
    if (!icon.getClientRects().length || icon.closest(".photo, .photoView"))
      continue;
    for (let node = icon; node; node = node.parentElement) {
      if (
        node.matches('button, a, [role="button"], [role="img"]') &&
        node !== icon
      )
        break;
      if (
        node !== icon &&
        (node.childElementCount !== 1 || node.textContent.trim())
      )
        break;
      const style = getComputedStyle(node);
      if (
        style.backgroundColor !== "rgba(0, 0, 0, 0)" ||
        style.backgroundImage !== "none" ||
        style.boxShadow !== "none" ||
        ["Top", "Bottom", "Left", "Right"].some(
          (side) => parseFloat(style["border" + side + "Width"]) > 0,
        )
      ) {
        violations.push(node.outerHTML.slice(0, 100));
        break;
      }
    }
  }
  return violations;
}

// Check rendered text against the adjacent punctuation, independent of icon size.
function raisedMentions() {
  const mentions = document.querySelectorAll(
    ".groupLog p .member, .bubble .member",
  );
  const range = document.createRange();
  const misaligned = [];
  for (const el of mentions) {
    const text = el.lastChild,
      adjacent = el.nextSibling;
    if (
      text.nodeType !== Node.TEXT_NODE ||
      adjacent?.nodeType !== Node.TEXT_NODE
    )
      throw new Error("Expected mention and adjacent text in group fixture");
    range.selectNodeContents(text);
    const top = range.getBoundingClientRect().top;
    range.setStart(adjacent, 0);
    range.setEnd(adjacent, 1);
    if (range.getBoundingClientRect().top !== top)
      misaligned.push(el.textContent);
  }
  return { count: mentions.length, misaligned };
}

const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
  });
  page.setDefaultTimeout(4000);
  const check = async () =>
    assert.deepEqual(await page.evaluate(framedMarks), []);
  for (const layout of ["Inline", "Split", "Journal"]) {
    await page.goto(
      new URL("../rinkie.html?chat=" + layout + "#Apricot", import.meta.url)
        .href,
    );
    await page.locator(".shell").waitFor();
    await check();
  }
  await page
    .getByRole("button", { name: "Customer feedback", exact: true })
    .first()
    .click();
  await page
    .locator('[data-cite="Answer"]')
    .evaluate((el) => window.getSelection().selectAllChildren(el));
  const cite = page.getByRole("button", { name: "Cite", exact: true });
  await cite.hover();
  await check();
  await cite.click();
  const mark = page.locator(".attachment .mark");
  await mark.waitFor();
  await page
    .locator(".chatLane input[type=file][multiple]")
    .setInputFiles(new URL("images/kyoto.webp", import.meta.url).pathname);
  await page.locator(".attachment.photo img").evaluate((img) => img.decode());
  await check();
  await mark.evaluate((icon) => {
    const tile = document.createElement("span");
    tile.style.cssText =
      "background:white;padding:6px;border-radius:8px;box-shadow:0 1px 3px #0002";
    icon.replaceWith(tile);
    tile.append(icon);
  });
  const violations = await page.evaluate(framedMarks);
  assert.equal(violations.length, 1);
  assert.match(violations[0], /background: white/);
  console.log(
    "Flat marks, toolbar hover and photo passed. Nested Atlas frame caught.",
  );
  // Keep a contextual decision possible without adding a permanent action strip.
  function replyClutter() {
    const reply = document.querySelector("[data-tour]");
    const last = reply.lastElementChild;
    const toolbar =
      last.matches("button:not(:has(img))") ||
      last.querySelectorAll(":scope > button").length > 1;
    const fills = Array.from(
      reply.querySelectorAll("button[aria-pressed]"),
    ).filter((b) => getComputedStyle(b).backgroundColor !== "rgba(0, 0, 0, 0)");
    return {
      toolbar,
      fills: fills.length,
      inlineTools: !!reply.querySelector(".replyBox,.historyFind,.sound"),
    };
  }
  for (const title of [
    "Launch check",
    "Weekend research",
    "Travel journal",
    "Catch up",
    "Trip group",
    "Point and talk",
    "On the move",
    "Dinner with Emi",
  ]) {
    await page.goto(
      new URL(
        "../rinkie.html?tour=" + encodeURIComponent(title),
        import.meta.url,
      ).href,
    );
    await page.locator("[data-tour]").waitFor();
    if (title === "Trip group") {
      for (const width of [1440, 390, 320]) {
        await page.setViewportSize({ width, height: 900 });
        await page.evaluate(() => document.fonts.ready);
        assert.deepEqual(await page.evaluate(raisedMentions), {
          count: 4,
          misaligned: [],
        });
      }
      const regression = await page.addStyleTag({
        content: ".shell button.member{display:inline-flex;align-items:center}",
      });
      assert.deepEqual((await page.evaluate(raisedMentions)).misaligned, [
        "Nova",
        "Atlas",
        "Nova",
        "Maya",
      ]);
      await regression.evaluate((el) => el.remove());
      await page.setViewportSize({ width: 1440, height: 900 });
      console.log(
        "Inline names align with punctuation. Icon-led baseline regression caught.",
      );
    }
    await check();
    assert.deepEqual(
      await page.evaluate(replyClutter),
      { toolbar: false, fills: 0, inlineTools: false },
      title,
    );
  }
  await page.getByText("Review invitation", { exact: true }).click();
  assert.equal(
    await page.getByText("Approve invite", { exact: true }).isVisible(),
    true,
  );
  assert.equal((await page.evaluate(replyClutter)).toolbar, false);
  await page.locator("[data-tour]").evaluate((el) => {
    const row = document.createElement("div");
    row.innerHTML =
      '<button aria-pressed="true" style="background:#ead8d0">7 PM</button><button style="background:#ddd">8 PM</button>';
    el.append(row);
  });
  assert.deepEqual(await page.evaluate(replyClutter), {
    toolbar: true,
    fills: 1,
    inlineTools: false,
  });
  console.log("Rejected a tinted choice strip. Explicit invite review passed.");
  // Sample the actual rendered inset edge and its neighboring fill. A radius
  // in computed CSS alone missed the Graphite card blending into the chat.
  async function raisedEdge(selector) {
    const image = await page.locator(selector).first().screenshot();
    return page.evaluate(async (src) => {
      const img = new Image();
      img.src = "data:image/png;base64," + src;
      await img.decode();
      const canvas = document.createElement("canvas");
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(img, 0, 0);
      // The element can begin on a fractional pixel, so inspect both edge pixels.
      const [first, second, fill] = [0, 1, 4].map(
        (x) => ctx.getImageData(x, Math.floor(img.height / 2), 1, 1).data,
      );
      return [first, second].some((edge) =>
        edge.some((channel, i) => channel !== fill[i]),
      );
    }, image.toString("base64"));
  }
  for (const [scene, selector] of [
    ["Trip group", ".groupLog .turn p"],
    ["Dinner with Emi", ".eventDraft"],
  ]) {
    await page.goto(
      new URL(
        "../rinkie.html?tour=" + encodeURIComponent(scene) + "#Graphite",
        import.meta.url,
      ).href,
    );
    const surface = page.locator(selector).first();
    await surface.waitFor();
    if (scene === "Dinner with Emi") {
      const old = await page.addStyleTag({
        content:
          ".tour .eventDraft{background:var(--gh-surface);box-shadow:none}",
      });
      assert.equal(await raisedEdge(selector), false);
      await old.evaluate((el) => el.remove());
      await page.locator(".timeLink select").selectOption("2");
    }
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      const shape = () =>
        surface.evaluate((el) => {
          const s = getComputedStyle(el);
          return [
            s.borderRadius,
            s.padding,
            s.display,
            ...Array.from(el.querySelectorAll("button,select"), (x) => [
              x.textContent,
              x.getClientRects().length > 0,
            ]),
          ];
        });
      const original = await shape();
      for (const mode of ["dark", "light"]) {
        await page
          .locator(".shell")
          .evaluate((el, value) => (el.dataset.ghoul = value), mode);
        assert.equal(await raisedEdge(selector), true, scene + " " + mode);
        assert.deepEqual(await shape(), original);
      }
      if (scene === "Dinner with Emi")
        assert.equal(await page.locator(".timeLink select").inputValue(), "2");
    }
  }
  console.log(
    "Raised edges and controls survived theme changes. Flat Graphite card caught.",
  );
} finally {
  await browser.close();
}
