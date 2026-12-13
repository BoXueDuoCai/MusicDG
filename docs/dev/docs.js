(function () {
  const body = document.body;
  const closeNav = () => body.classList.remove("nav-open");
  document.querySelector("[data-nav-toggle]")?.addEventListener("click", () => body.classList.toggle("nav-open"));
  document.querySelector("[data-nav-close]")?.addEventListener("click", closeNav);
  document.querySelector("[data-nav-backdrop]")?.addEventListener("click", closeNav);

  document.querySelectorAll(".sidebar a.nav-link").forEach((link) => {
    link.addEventListener("click", (event) => {
      const href = link.getAttribute("href");
      const target = href && href.startsWith("#") ? document.querySelector(href) : null;
      if (!target) {
        closeNav();
        return;
      }
      event.preventDefault();
      closeNav();
      setTimeout(() => {
        target.scrollIntoView({ behavior: "smooth", block: "start" });
        history.replaceState(null, "", href);
      }, 40);
    });
  });

  const links = [...document.querySelectorAll(".sidebar a.nav-link")];
  const sections = links
    .map((link) => document.querySelector(link.getAttribute("href")))
    .filter(Boolean);
  const byId = new Map(links.map((link) => [link.getAttribute("href").slice(1), link]));

  function activate() {
    let current = sections[0];
    for (const section of sections) {
      if (section.getBoundingClientRect().top <= 120) current = section;
    }
    links.forEach((link) => link.classList.remove("active"));
    if (current) byId.get(current.id)?.classList.add("active");
  }
  document.addEventListener("scroll", activate, { passive: true });
  activate();

  document.querySelectorAll("pre").forEach((pre) => {
    const button = document.createElement("button");
    button.className = "copy-btn";
    button.type = "button";
    button.textContent = "复制";
    button.addEventListener("click", async () => {
      const code = pre.querySelector("code");
      const text = (code ? code.innerText : pre.innerText) || "";
      try {
        await navigator.clipboard.writeText(text);
        button.textContent = "已复制";
      } catch {
        button.textContent = "复制失败";
      }
      setTimeout(() => (button.textContent = "复制"), 1400);
    });
    pre.appendChild(button);
  });

  document.querySelectorAll("[data-filter]").forEach((input) => {
    input.addEventListener("input", () => {
      const value = input.value.trim().toLowerCase();
      document.querySelectorAll(".sidebar .nav-group").forEach((group) => {
        let visible = 0;
        group.querySelectorAll("a.nav-link").forEach((link) => {
          const match = !value || link.textContent.toLowerCase().includes(value);
          link.style.display = match ? "" : "none";
          if (match) visible++;
        });
        group.style.display = visible ? "" : "none";
      });
    });
  });
})();
