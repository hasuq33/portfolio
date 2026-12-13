import { ArrowUpRight } from "lucide-react";
import {
  publicBlogPath,
  searchPublicBlogs,
  type PublicBlog,
} from "@/lib/public-blogs";
import { websiteRoutes } from "@/config/website-navigation";
import { HomeTextLink } from "./HomeSections";

const publicationDate = new Intl.DateTimeFormat("en", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

async function recentArticles(): Promise<PublicBlog[]> {
  try {
    // The existing public feed is published-only and ordered newest first.
    const result = await searchPublicBlogs(new URLSearchParams({ page: "1" }), {
      revalidate: 300,
      timeoutMs: 2000,
    });
    return result?.records.slice(0, 3) ?? [];
  } catch {
    return [];
  }
}

export async function EngineeringJournal() {
  const articles = await recentArticles();

  return (
    <section
      className="bt-section bt-wrap bt-journal"
      aria-labelledby="journal-title"
    >
      <p className="bt-eyebrow">From our workspace</p>
      <div className="bt-section-head bt-grid">
        <h2 id="journal-title">
          Things we’re building, learning and exploring.
        </h2>
        <div>
          <p>
            Product announcements, technical discoveries and lessons from
            building software. A closer look at how our ideas become practical
            applications.
          </p>
          <HomeTextLink href={websiteRoutes.news}>
            Explore our journal
          </HomeTextLink>
        </div>
      </div>
      {articles.length > 0 && (
        <ul className="bt-journal__list" aria-label="Latest published articles">
          {articles.map((article) => {
            const published = article.publishedAt
              ? new Date(article.publishedAt)
              : null;
            return (
              <li key={article._id}>
                <article>
                  <p className="bt-journal__metadata">
                    {article.categoryId?.name && (
                      <span>{article.categoryId.name}</span>
                    )}
                    {published && Number.isFinite(published.getTime()) && (
                      <time dateTime={article.publishedAt}>
                        {publicationDate.format(published)}
                      </time>
                    )}
                  </p>
                  <div>
                    <h3>
                      <a href={publicBlogPath(article)}>
                        {article.title}
                        <ArrowUpRight size={22} aria-hidden="true" />
                      </a>
                    </h3>
                    {article.excerpt && <p>{article.excerpt}</p>}
                  </div>
                </article>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
