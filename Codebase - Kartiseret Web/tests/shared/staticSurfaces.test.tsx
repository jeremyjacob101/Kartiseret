import { BottomBar, CookieNotice } from "../../src/components/bars/BottomBar";
import SiteInformation from "../../src/components/legal/SiteInformation";
import { siteInformationPages } from "../../src/routing/siteInformation";
import { render, screen, within } from "@testing-library/react";
import { LocaleProvider } from "../../src/i18n/locale";
import { describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router";

describe("site information", () => {
  it.each([
    [
      "en",
      "Cookie notice",
      "cookieless analytics. By continuing to browse, you agree to these uses.",
    ],
    [
      "he",
      "הודעה על שימוש בעוגיות",
      "ללא עוגיות. המשך הגלישה מהווה הסכמה לשימושים אלה.",
    ],
  ] as const)("explains analytics and continued browsing in %s", async (
    language,
    label,
    message,
  ) => {
    render(
      <MemoryRouter>
        <LocaleProvider initialLanguage={language}>
          <CookieNotice />
        </LocaleProvider>
      </MemoryRouter>,
    );
    expect(
      await screen.findByRole("region", { name: label }),
    ).toHaveTextContent(message);
  });

  it("preserves source attribution, secure provider links and rights contacts", () => {
    const credits = siteInformationPages.find(
      ({ path }) => path === "/attribution",
    )!;
    render(
      <MemoryRouter>
        <SiteInformation page={credits} />
      </MemoryRouter>,
    );

    expect(
      screen.getByRole("heading", { name: "Credits", level: 1 }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "This product uses the TMDB API but is not endorsed or certified by TMDB.",
      ),
    ).toBeInTheDocument();
    const providers = Array.from(
      document.querySelectorAll(".site-info-sources a"),
    );
    expect(providers).toHaveLength(20);
    for (const link of providers) {
      expect(link).toHaveAttribute("target", "_blank");
      expect(link).toHaveAttribute("rel", "noreferrer");
      expect(link.querySelector("img")).toHaveAttribute("alt", "");
    }
    expect(screen.getByRole("link", { name: "TMDb" })).toHaveAttribute(
      "href",
      "https://www.themoviedb.org/",
    );
    expect(
      screen.getByRole("link", { name: "third-party software notices" }),
    ).toHaveAttribute("href", "/third-party-licenses.txt");
    expect(screen.getByText(/Rights in screening listings/)).toHaveTextContent(
      "Kartiseret claims no ownership of these materials.",
    );
    expect(
      screen.getByText(/no partnership, sponsorship, or affiliation/),
    ).toBeVisible();
    expect(screen.getByText(/report suspected infringement/)).toBeVisible();
    expect(
      screen.getByRole("link", { name: "jeremyjacob101@gmail.com" }),
    ).toHaveAttribute(
      "href",
      expect.stringContaining("mailto:jeremyjacob101@gmail.com"),
    );
  });

  it.each([
    [
      "en",
      "Thanks",
      "Thank you to Alison, Shaun, Yoni, Alan, Josh, Yoni, Michal, Tom, Moshe",
    ],
    [
      "he",
      "תודות",
      "תודה לאליסון, לשון, ליוני, לאלן, לג׳וש, ליוני, למיכל, לתום, למשה",
    ],
  ] as const)(
    "credits Alison first and includes the other contributors in %s",
    (language, heading, names) => {
      const credits = siteInformationPages.find(
        ({ path }) => path === "/attribution",
      )!;
      render(
        <MemoryRouter>
          <LocaleProvider initialLanguage={language}>
            <SiteInformation page={credits} />
          </LocaleProvider>
        </MemoryRouter>,
      );
      expect(screen.getByRole("region", { name: heading })).toHaveTextContent(
        names,
      );
    },
  );

  it("explains why showtimes are compiled and where to verify them", () => {
    const terms = siteInformationPages.find(({ path }) => path === "/terms")!;
    render(
      <MemoryRouter>
        <SiteInformation page={terms} />
      </MemoryRouter>,
    );

    expect(screen.getByText(/to help you plan your visit/)).toHaveTextContent(
      "Check the cinema’s listing",
    );
  });

  it("explains browser storage, analytics, and Israeli privacy rules", () => {
    const privacy = siteInformationPages.find(
      ({ path }) => path === "/privacy",
    )!;
    render(
      <MemoryRouter initialEntries={["/privacy"]}>
        <SiteInformation page={privacy} />
      </MemoryRouter>,
    );

    expect(screen.getByText(/uses sign-in cookies/)).toHaveTextContent(
      "can sign you out and reset these local choices",
    );
    expect(
      screen.getByText(/Vercel Web Analytics measures visits/),
    ).toHaveTextContent("It uses no analytics cookies.");
    expect(
      screen.getByText(/YouTube’s privacy-enhanced player/),
    ).toHaveTextContent(
      "Some Coming Soon movie details can load the YouTube player before you press Play.",
    );
    expect(screen.getByText(/Web sessions expire 30 days/)).toBeVisible();

    const privacyRules = within(
      screen.getByRole("region", { name: "Israeli privacy rules" }),
    );
    expect(
      privacyRules.getByText(/apply Israel’s Privacy Protection Law/),
    ).toBeVisible();
    expect(privacyRules.getByText(/Analytics by default/)).toBeVisible();
    expect(
      privacyRules.getByText(/apply that guidance with users in mind/),
    ).toBeVisible();
    expect(
      privacyRules.getByText(/glad to hear from anyone/),
    ).toHaveTextContent("access, correct, or delete personal information");
    expect(
      privacyRules.getByRole("link", { name: "jeremyjacob101@gmail.com" }),
    ).toHaveAttribute(
      "href",
      expect.stringContaining("mailto:jeremyjacob101@gmail.com"),
    );
    expect(
      privacyRules.getByRole("link", {
        name: "Privacy Protection Law in Hebrew",
      }),
    ).toHaveAttribute(
      "href",
      "https://main.knesset.gov.il/apps-lgs/legislation/main/laws/2000234",
    );
    expect(
      privacyRules.getByRole("link", { name: /guidance on consent/ }),
    ).toHaveAttribute("href", "https://www.gov.il/he/pages/consent-2026");
  });

  it.each([
    ["2026-12-31T21:59:59Z", "2026"],
    ["2026-12-31T22:00:00Z", "2027"],
  ])("renders the Israeli calendar year at %s", (instant, year) => {
    vi.setSystemTime(new Date(instant));
    try {
      render(
        <MemoryRouter>
          <BottomBar />
        </MemoryRouter>,
      );

      expect(
        screen.getByRole("contentinfo").querySelector(".bottom-bar-credit"),
      ).toHaveTextContent(`©${year} Kartiseret`);
    } finally {
      vi.useRealTimers();
    }
  });

  it("lists the five footer destinations and marks only the current page", () => {
    render(
      <MemoryRouter initialEntries={["/privacy"]}>
        <BottomBar />
      </MemoryRouter>,
    );

    const footerNavigation = within(
      screen.getByRole("navigation", { name: "Footer" }),
    );
    expect(
      footerNavigation
        .getAllByRole("link")
        .map((link) => [link.textContent, link.getAttribute("href")]),
    ).toEqual([
      ["Support", "/support"],
      ["Accessibility", "/accessibility"],
      ["Privacy", "/privacy"],
      ["Terms of Use", "/terms"],
      ["Credits", "/attribution"],
    ]);
    expect(
      footerNavigation.getByRole("link", { name: "Privacy", current: "page" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Jeremy Jacob on GitHub" }),
    ).toHaveAttribute("rel", "noreferrer");
    expect(
      screen.getByRole("link", { name: "Jeremy Jacob on LinkedIn" }),
    ).toHaveAttribute("target", "_blank");
  });
});
