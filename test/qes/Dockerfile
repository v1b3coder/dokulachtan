# Test image pro QES RSpec harness.
#
# Vychází z produkčního DocuSeal image (Ruby 4.0.9, libpdfium.so, produkční gemy)
# a doinstaluje vývojové/testovací gemy (rspec-rails, factory_bot, capybara, ...).
# Repo forku se do kontejneru mountuje na /app (image má vlastní /app = upstream release).
#
#   podman build -t dokulachtan-qes-test -f test/qes/Dockerfile .
#
# Bez tohoto image by `bundle exec rspec` v image nešlo (BUNDLE_WITHOUT=development:test).
# Pin na 3.3.6: Ruby 4.0.9 odpovídá forku (vendor/docuseal.rev); při bumpu pinu
# forku posuň QES_DOCUSEAL_VERSION v Makefile (build arg + assety pro spec/system).
ARG DOCUSEAL_VERSION=3.3.6
FROM docker.io/docuseal/docuseal:${DOCUSEAL_VERSION}

USER root

# WORKDIR image je /data/docuseal (volume), Gemfile je v /app
WORKDIR /app
ENV BUNDLE_GEMFILE=/app/Gemfile

# build-base je potřeba pro nativní extenze dev/test gemů (pokud nějaká je)
RUN apk add --no-cache build-base git yaml-dev

# BUNDLE_WITHOUT z image přepíšeme na prázdno → doinstalují se dev/test gemy
RUN BUNDLE_WITHOUT='' bundle install --jobs 4 --retry 3
