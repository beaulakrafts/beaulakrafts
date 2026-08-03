const WHATSAPP_NUMBER = "91XXXXXXXXXX"; // TODO: replace with the real WhatsApp number, digits only, country code first

let allProducts = [];
let activeCategory = "all";
let searchTerm = "";

const grid = document.getElementById("product-grid");
const emptyNote = document.getElementById("empty-note");

function money(n) {
  return "₹" + Number(n).toLocaleString("en-IN");
}

function whatsappLink(product) {
  const text = encodeURIComponent(
    `Hi Beaulakrafts, I'd like to order the "${product.name}" (${money(product.price)}). Is it in stock?`
  );
  return `https://wa.me/${WHATSAPP_NUMBER}?text=${text}`;
}

function render() {
  const filtered = allProducts.filter((p) => {
    const matchesCategory = activeCategory === "all" || p.category === activeCategory;
    const haystack = `${p.name} ${p.fragrance}`.toLowerCase();
    const matchesSearch = haystack.includes(searchTerm.toLowerCase());
    return matchesCategory && matchesSearch;
  });

  if (filtered.length === 0) {
    grid.innerHTML = "";
    emptyNote.hidden = false;
    return;
  }
  emptyNote.hidden = true;

  grid.innerHTML = filtered
    .map(
      (p) => `
    <article class="product-card">
      <img src="${p.image}" alt="${p.name}" loading="lazy">
      <div class="card-body">
        <p class="card-category">${p.category}</p>
        <h3>${p.name}</h3>
        <p class="card-fragrance">${p.fragrance}</p>
        <p class="card-desc">${p.description || ""}</p>
        <div class="card-footer">
          <span class="card-price">${money(p.price)}</span>
          <span class="card-burn">${p.burn_time || ""}</span>
        </div>
        <a class="card-enquire" href="${whatsappLink(p)}" target="_blank" rel="noopener">Enquire on WhatsApp</a>
      </div>
    </article>
  `
    )
    .join("");
}

async function loadProducts() {
  try {
    const res = await fetch("content/products.json");
    if (!res.ok) throw new Error("Could not load catalogue");
    const data = await res.json();
    allProducts = data.items || [];
    render();
  } catch (err) {
    grid.innerHTML = `<p class="empty-note">The catalogue couldn't be loaded. Refresh, or check back shortly.</p>`;
    console.error(err);
  }
}

document.getElementById("search-input").addEventListener("input", (e) => {
  searchTerm = e.target.value;
  render();
});

document.getElementById("filter-chips").addEventListener("click", (e) => {
  const btn = e.target.closest(".chip");
  if (!btn) return;
  document.querySelectorAll(".chip").forEach((c) => c.classList.remove("is-active"));
  btn.classList.add("is-active");
  activeCategory = btn.dataset.category;
  render();
});

document.getElementById("year").textContent = new Date().getFullYear();

loadProducts();
