# Changelog

## [0.10.0](https://github.com/renkonos/renkonos/compare/v0.9.0...v0.10.0) (2026-12-25)


### Features

* **dashboard:** draw RenkonOS its own icons and refine the shell ([#513](https://github.com/renkonos/renkonos/issues/513)) ([6f3b6d4](https://github.com/renkonos/renkonos/commit/6f3b6d403acaf3acafa1f7d1f23256a379f67fbf))

## [0.9.0](https://github.com/renkonos/renkonos/compare/v0.8.0...v0.9.0) (2026-12-24)


### Features

* **dashboard:** redesign the chat surface ([#509](https://github.com/renkonos/renkonos/issues/509)) ([1a1ccf1](https://github.com/renkonos/renkonos/commit/1a1ccf111ac4515773a5d2a6f33a80e2a8f42062))


### Bug Fixes

* **dashboard:** code blocks, evals header and graph on phones ([#512](https://github.com/renkonos/renkonos/issues/512)) ([cd9171f](https://github.com/renkonos/renkonos/commit/cd9171f620cc5789d896930870bdf1e2a8365708))
* **dashboard:** stop the PDF crash and open citations at the passage ([#511](https://github.com/renkonos/renkonos/issues/511)) ([ac1cec8](https://github.com/renkonos/renkonos/commit/ac1cec8a34bd5198be88b1edcf492d55e5a58c78))

## [0.8.0](https://github.com/renkonos/renkonos/compare/v0.7.0...v0.8.0) (2026-12-24)


### Features

* **www:** draw each docs page and use one line weight ([#507](https://github.com/renkonos/renkonos/issues/507)) ([75f1140](https://github.com/renkonos/renkonos/commit/75f11407fbf9c714c3f7e5791b35d7ef3406900f))


### Bug Fixes

* **www:** tell one story across the site ([#506](https://github.com/renkonos/renkonos/issues/506)) ([a1b07ae](https://github.com/renkonos/renkonos/commit/a1b07aeb287c4abbd948e2056123f7cc9107e387))

## [0.7.0](https://github.com/renkonos/renkonos/compare/v0.6.0...v0.7.0) (2026-12-24)


### Features

* **eval:** compare two runs question by question ([#505](https://github.com/renkonos/renkonos/issues/505)) ([5af1bda](https://github.com/renkonos/renkonos/commit/5af1bda6ffd5aa986e8a976d73d832b1ad51ecc7))


### Bug Fixes

* **eval:** reject answer runs when the reranker failed ([#502](https://github.com/renkonos/renkonos/issues/502)) ([128b6f3](https://github.com/renkonos/renkonos/commit/128b6f3daab3b29355c81cf1434df531e491d1fe))


### Performance

* **eval:** answer every question before judging ([#504](https://github.com/renkonos/renkonos/issues/504)) ([a844988](https://github.com/renkonos/renkonos/commit/a844988a79b8781f361b02e556bd70fee26c02b1))

## [0.6.0](https://github.com/renkonos/renkonos/compare/v0.5.0...v0.6.0) (2026-12-23)


### Features

* **mcp:** return dates with search results ([#492](https://github.com/renkonos/renkonos/issues/492)) ([b6eed09](https://github.com/renkonos/renkonos/commit/b6eed09ceb3bc4a68618dc1536a7e3add9211135))
* **mcp:** return evidence for relations ([#481](https://github.com/renkonos/renkonos/issues/481)) ([8610f92](https://github.com/renkonos/renkonos/commit/8610f92fd53145d29b70fd97ba1d2b5623a227c8))
* **plugin:** add Claude Code and Codex plugin ([#490](https://github.com/renkonos/renkonos/issues/490)) ([8d7bba5](https://github.com/renkonos/renkonos/commit/8d7bba54dff8b65ecb3c33e42be64c34f8c0f5ad))


### Bug Fixes

* correct licences and public claims ([#483](https://github.com/renkonos/renkonos/issues/483)) ([bc88d45](https://github.com/renkonos/renkonos/commit/bc88d455eff3e42d71b2845ec8db9be3daec92b5))
* **dashboard:** show the right tool state after an approval ([#497](https://github.com/renkonos/renkonos/issues/497)) ([52b07b5](https://github.com/renkonos/renkonos/commit/52b07b5356b49304841df16d119fe04c9f105a37))
* **dashboard:** stop a turn while a tool runs ([#498](https://github.com/renkonos/renkonos/issues/498)) ([c04b440](https://github.com/renkonos/renkonos/commit/c04b44083e3b7a6efef3fcaaa3d2571cfe6b2934))
* **dashboard:** stop React hydration error [#418](https://github.com/renkonos/renkonos/issues/418) ([#496](https://github.com/renkonos/renkonos/issues/496)) ([ce87199](https://github.com/renkonos/renkonos/commit/ce8719988188658834476a56ed4cb266a5a60c37))
* **inference:** turn reasoning off for think: false ([#486](https://github.com/renkonos/renkonos/issues/486)) ([4ac47c1](https://github.com/renkonos/renkonos/commit/4ac47c1d8a64bb047da6017afdb0f29eb63cd630))
* replace stale model ids ([#484](https://github.com/renkonos/renkonos/issues/484)) ([5467f54](https://github.com/renkonos/renkonos/commit/5467f545ef2026cb97fcac33d1064493664cad44))
* **sidecars:** clear six transformers alerts ([#478](https://github.com/renkonos/renkonos/issues/478)) ([0576aac](https://github.com/renkonos/renkonos/commit/0576aace07764d97557ce71be6259a947afe914b))
* **storage:** raise vector search recall at scale ([#495](https://github.com/renkonos/renkonos/issues/495)) ([190dba1](https://github.com/renkonos/renkonos/commit/190dba16f2836821183dc6a1a5dad0c57285da44))
* **web:** block SSRF through redirects ([#480](https://github.com/renkonos/renkonos/issues/480)) ([39d9111](https://github.com/renkonos/renkonos/commit/39d9111866ae060812e993194dc0ff5f4b24b79b))

## [0.5.0](https://github.com/renkonos/renkonos/compare/v0.4.0...v0.5.0) (2026-12-23)


### Features

* **dashboard:** adopt Spinner, Drawer, ButtonGroup ([#477](https://github.com/renkonos/renkonos/issues/477)) ([e47dd73](https://github.com/renkonos/renkonos/commit/e47dd73181aef9c1090c7eb5c1fb92e2431c1419))


### Bug Fixes

* **deps:** update es-toolkit and css-select ([#475](https://github.com/renkonos/renkonos/issues/475)) ([4063065](https://github.com/renkonos/renkonos/commit/406306556de6c05038520d4efbdc3e54b90c45e7))


### Performance

* **dashboard:** load charts and diagrams on demand ([#471](https://github.com/renkonos/renkonos/issues/471)) ([4dd8cdf](https://github.com/renkonos/renkonos/commit/4dd8cdf1288dec49b932ab9dd851cbf639d6ae45))

## [0.4.0](https://github.com/renkonos/renkonos/compare/v0.3.1...v0.4.0) (2026-12-22)


### Features

* **release:** publish the Docker image for arm64 ([#467](https://github.com/renkonos/renkonos/issues/467)) ([109bacd](https://github.com/renkonos/renkonos/commit/109bacd93e05a71302f7bcc19069d72caf9dadf3))


### Bug Fixes

* **release:** make the Docker install work as documented ([#466](https://github.com/renkonos/renkonos/issues/466)) ([88c7b68](https://github.com/renkonos/renkonos/commit/88c7b685ac4f87c670dc5019ad58dc961cfe3910))

## [0.3.1](https://github.com/renkonos/renkonos/compare/v0.3.0...v0.3.1) (2026-12-22)


### Bug Fixes

* **release:** make compiled binaries self-contained ([#464](https://github.com/renkonos/renkonos/issues/464)) ([cefc76d](https://github.com/renkonos/renkonos/commit/cefc76df4b2e13bdaddfedc3a2a8bc3bd2588fd8))

## [0.3.0](https://github.com/renkonos/renkonos/compare/v0.2.1...v0.3.0) (2026-12-22)


### Features

* **dashboard:** move the chat to TanStack AI ([#460](https://github.com/renkonos/renkonos/issues/460)) ([60ae6ae](https://github.com/renkonos/renkonos/commit/60ae6aeb3f1b00d9ab11dc87f2631a5b2db1828a))


### Bug Fixes

* **dashboard:** keep chat runs alive across refreshes and drops ([#461](https://github.com/renkonos/renkonos/issues/461)) ([1e1ca65](https://github.com/renkonos/renkonos/commit/1e1ca652047137a11e4af2affcbc4546efa9a33f))


### Performance

* **release:** compile binaries with AOT or bytecode ([#463](https://github.com/renkonos/renkonos/issues/463)) ([b7e332e](https://github.com/renkonos/renkonos/commit/b7e332edca584607e6431d02207bd2b3c6e4f4e6))

## [0.2.1](https://github.com/renkonos/renkonos/compare/v0.2.0...v0.2.1) (2026-12-20)


### Bug Fixes

* **release:** embed native bindings in every binary ([#457](https://github.com/renkonos/renkonos/issues/457)) ([0b1095a](https://github.com/renkonos/renkonos/commit/0b1095acbcaae4b6364a3175ffd35bfe50cc13ba))

## [0.2.0](https://github.com/renkonos/renkonos/compare/v0.1.0...v0.2.0) (2026-12-20)


### Features

* **init:** smooth the from-source setup ([#455](https://github.com/renkonos/renkonos/issues/455)) ([a3e5bcd](https://github.com/renkonos/renkonos/commit/a3e5bcd8d7b57d5a747003d24d4c538384184dbb))


### Bug Fixes

* close install holes in www, compose, wizard and doctor ([#451](https://github.com/renkonos/renkonos/issues/451)) ([1f9d499](https://github.com/renkonos/renkonos/commit/1f9d49980a5cb935e522a26283f14f1f47b73251))
* **service:** make Linux source installs work end to end ([#453](https://github.com/renkonos/renkonos/issues/453)) ([f5ecb58](https://github.com/renkonos/renkonos/commit/f5ecb58bdd97e1aa3aca1dd43b6876ec4bde70e0))
