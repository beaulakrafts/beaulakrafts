import Image from "next/image";
import Link from "next/link";
import { Footer } from "../components/footer";
import { Header } from "../components/header";
import { Hero } from "../components/hero";
import { CollectionCard } from "../components/collection-card";
import { ProductCard } from "../components/product-card";
import {
  getPublicCategories,
  getPublicProducts,
} from "@/lib/public-catalog";

function formatPrice(price: string) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(Number(price));
}

export default async function Home() {
  const [products, categories] = await Promise.all([
    getPublicProducts(),
    getPublicCategories(),
  ]);
  const featuredProducts = products.slice(0, 8);
  const studioProducts = products.slice(0, 3);

  return (
    <>
      <div className="announcement">
        <p>Handmade with care, for the moments that matter</p>
      </div>
      <Header categories={categories} />
      <main>
        <Hero />

        <section className="section collection-section" id="collections">
          <div className="section-heading">
            <p className="eyebrow">Find your little ritual</p>
            <h2 className="serif">Made for giving. Lovely to keep.</h2>
            <p className="section-intro">
              Explore thoughtful pieces for home, celebration and everything
              in between.
            </p>
          </div>
          <div className="collection-grid">
            {categories.slice(0, 4).map((category) => {
              const categoryProduct = products.find(
                (product) => product.category.id === category.id,
              );
              const image = categoryProduct?.images.find(
                (productImage) => productImage.url !== null,
              )?.url;
              return (
                <CollectionCard
                  alt={category.name}
                  description="Explore this collection"
                  href={`/category/${category.slug}`}
                  image={image}
                  key={category.id}
                  title={category.name}
                />
              );
            })}
          </div>
        </section>

        <section className="section bestsellers-section" id="bestsellers">
          <div className="section-heading section-heading-row">
            <div>
              <p className="eyebrow">Bestsellers</p>
              <h2 className="serif">A few things we make</h2>
            </div>
            <p className="section-intro">
              Discover handcrafted candles and thoughtful gifts.
            </p>
          </div>
          {featuredProducts.length > 0 ? (
            <div className="product-grid">
              {featuredProducts.map((product) => (
                <ProductCard
                  alt={product.name}
                  href={`/product/${product.slug}`}
                  image={
                    product.images.find((image) => image.url !== null)?.url
                  }
                  key={product.id}
                  name={product.name}
                  price={formatPrice(product.price)}
                  unavailable={!product.inStock}
                />
              ))}
            </div>
          ) : (
            <p className="development-note">
              There are currently no published products available.
            </p>
          )}
        </section>

        <section className="story-section" id="story">
          <div className="story-image-wrap">
            <Image
              src="/images/giftset.svg"
              alt="Illustration of handmade candle gifts"
              fill
              sizes="(max-width: 760px) 100vw, 50vw"
            />
            <span className="image-caption">A little care in every detail</span>
          </div>
          <div className="story-copy">
            <p className="eyebrow">A little about us</p>
            <h2 className="serif">Made with care. Created to be remembered.</h2>
            <p>
              BeaulaKrafts is a handmade candle and gifting brand, creating
              warm, thoughtful pieces for the everyday and the occasions you
              hold close.
            </p>
            <p>
              Each creation begins with care and a love for making the ordinary
              feel a little more personal.
            </p>
            <Link className="text-link" href="#story">
              Our story <span aria-hidden="true">→</span>
            </Link>
          </div>
        </section>

        <section className="gifting-section" id="gifting">
          <div className="gifting-inner">
            <p className="eyebrow">For the people you celebrate</p>
            <h2 className="serif">A thoughtful gift says it all.</h2>
            <p className="gifting-intro">
              Making a moment feel personal is our favourite part.
            </p>
            <ul className="gifting-list">
              <li>Personalised gifting</li>
              <li>Return favours</li>
              <li>Corporate gifting</li>
              <li>Custom hampers</li>
            </ul>
            <Link className="button button-light" href="#contact">
              Tell us what you have in mind
            </Link>
          </div>
          <div className="gifting-art">
            <Image
              src="/images/giftset.svg"
              alt="Illustration of candles arranged as a gift set"
              fill
              sizes="(max-width: 760px) 90vw, 40vw"
            />
          </div>
        </section>

        <section className="section instagram-section" id="instagram">
          <div className="section-heading">
            <p className="eyebrow">From the BeaulaKrafts studio</p>
            <h2 className="serif">A little more, soon.</h2>
            <p className="section-intro">
              This space is reserved for real studio moments. Photography and
              Instagram updates are coming soon.
            </p>
          </div>
          <div className="studio-grid" aria-label="Illustrated product previews">
            {studioProducts.map((product) => {
              const image = product.images.find(
                (productImage) => productImage.url !== null,
              )?.url;
              return (
                <div className="studio-tile" key={product.id}>
                  {image ? (
                    <Image
                      src={image}
                      alt={product.name}
                      fill
                      sizes="(max-width: 600px) 80vw, 30vw"
                      unoptimized
                    />
                  ) : (
                    <span>Image unavailable</span>
                  )}
                  <span>{product.name}</span>
                </div>
              );
            })}
          </div>
        </section>
      </main>
      <Footer categories={categories} />
    </>
  );
}
