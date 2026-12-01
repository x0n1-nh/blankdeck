<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/brand/blankdeck-dark.svg">
  <img src=".github/brand/blankdeck-light.svg" alt="BlankDeck" width="420">
</picture>

**Make your screen yours.**

An open-source launcher for Samsung Smart TVs, built for privacy and security, that you can customise.

It puts your favourite apps, folders, HDMI inputs and web links on one home screen. It has no ads, telemetry,
accounts or update checks, and it needs no root.

> **Status: early release, source only.** Tested on Samsung QE55Q65B, Tizen 6.5. There is no ready-made
> package: build it and sign it with your own Samsung certificate.
>
> **Known limit:** after a TV restart that ends on live TV, open BlankDeck once. Until then the Home button may stay
> on the Samsung Home. See [compatibility](docs/compatibility.md).

![BlankDeck Home screen in the browser demo](docs/screenshots/home.png)
_This screenshot show the minimal deck._
>
>
![BlankDeck Settings in the browser demo](docs/screenshots/settings.png)
_This screenshot show open settings._
>
>
_Browser demo on a computer with made-up apps and example icons and wallpaper, not photos of a TV._

## Make it yours

The screenshots show one setup. You can make the screen minimal, turn it into a gaming corner, or anything in between.

- Layouts: grid, scrolling, vertical or ultra-minimal, with several app sizes.
- Themes: Classic, Glass, Pop, Frost, Gloss, Amethyst, Mint and Halo.
- Backgrounds: your own pictures or videos, solid colours, gradients you can customise, or animated backgrounds.
- Home screen: apps, folders, a PS5 tile, HDMI inputs and web links, with your own icons.
- Clock and status: choose what the top of the screen shows.

The phone upload page and pictures from a web address use the network only when you start them. See
[Privacy and TV permissions](docs/privacy.md).

- [Install, move from AeroTizen, roll back and remove](docs/install.md)
- [Compatibility](docs/compatibility.md)
- [Build and verify](docs/building.md)
- [Troubleshooting](docs/troubleshooting.md) and [how it works](docs/how-it-works.md)
- [Security](SECURITY.md), [release notes](docs/release-notes/3.19.1.md), [change log](CHANGELOG.md) and
  [contributing](CONTRIBUTING.md)
- [TV settings for privacy](docs/settings.md) and [DNS blocklists](dns/)
- [Report a problem](https://github.com/x0n1-nh/blankdeck/issues)

Maintainer: x0n1. Project page: <https://github.com/x0n1-nh/blankdeck>.

## Origin and license

**BlankDeck is based on [AeroTizen](https://github.com/helalaou/AeroTizen)** by Hamza El Alaoui and its
contributors, under the [MIT license](LICENSE). Their copyright notice is kept. AeroTizen's Native Home, root,
button remapping, desktop app and release download features are not part of BlankDeck. Weather, Continue Watching,
the Cinema layout and Fireplace are switched off; some of their code is still in the source, unused. The background
service also still reads AeroTizen's Native Home mode; nothing in BlankDeck turns that mode on. The two certificates in
`cli/src/blankdeck/ca` are Samsung's certificate authority files, as shipped by AeroTizen. The DNS list comes from
AeroTizen, which credits community lists by wassname and hkamran80. For the history
before BlankDeck, see the AeroTizen repository (BlankDeck starts from its commit `f8f815b`). The backup file format and some internal names still say
`aerotizen`, so that saved data and backups keep working.

The wordmark lettering is based on Inter (SIL Open Font License); only vector outlines are included.

BlankDeck is not made or endorsed by Samsung or by the Tizen project.

## AeroTizen contributors

<table>
  <tr>
    <td align="center"><a href="https://github.com/helalaou"><img src="https://github.com/helalaou.png?size=100" width="64" height="64" alt="helalaou"><br><sub>helalaou</sub></a></td>
    <td align="center"><a href="https://github.com/metacurb"><img src="https://github.com/metacurb.png?size=100" width="64" height="64" alt="metacurb"><br><sub>metacurb</sub></a></td>
    <td align="center"><a href="https://github.com/oflarcade"><img src="https://github.com/oflarcade.png?size=100" width="64" height="64" alt="oflarcade"><br><sub>oflarcade</sub></a></td>
    <td align="center"><a href="https://github.com/motorgrid-ita"><img src="https://github.com/motorgrid-ita.png?size=100" width="64" height="64" alt="motorgrid-ita"><br><sub>motorgrid-ita</sub></a></td>
    <td align="center"><a href="https://github.com/cvvspb"><img src="https://github.com/cvvspb.png?size=100" width="64" height="64" alt="cvvspb"><br><sub>cvvspb</sub></a></td>
    <td align="center"><a href="https://github.com/tjmcleod8"><img src="https://github.com/tjmcleod8.png?size=100" width="64" height="64" alt="tjmcleod8"><br><sub>tjmcleod8</sub></a></td>
    <td align="center"><a href="https://github.com/jamesmcnicholas"><img src="https://github.com/jamesmcnicholas.png?size=100" width="64" height="64" alt="jamesmcnicholas"><br><sub>jamesmcnicholas</sub></a></td>
  </tr>
  <tr>
    <td align="center"><a href="https://github.com/cheack"><img src="https://github.com/cheack.png?size=100" width="64" height="64" alt="cheack"><br><sub>cheack</sub></a></td>
    <td align="center"><a href="https://github.com/gabriel1larocca"><img src="https://github.com/gabriel1larocca.png?size=100" width="64" height="64" alt="gabriel1larocca"><br><sub>gabriel1larocca</sub></a></td>
    <td align="center"><a href="https://github.com/DdotCDotP2015"><img src="https://github.com/DdotCDotP2015.png?size=100" width="64" height="64" alt="DdotCDotP2015"><br><sub>DdotCDotP2015</sub></a></td>
    <td align="center"><a href="https://github.com/DmzTheo"><img src="https://github.com/DmzTheo.png?size=100" width="64" height="64" alt="DmzTheo"><br><sub>DmzTheo</sub></a></td>
    <td align="center"><a href="https://github.com/twomore"><img src="https://github.com/twomore.png?size=100" width="64" height="64" alt="twomore"><br><sub>twomore</sub></a></td>
    <td align="center"><a href="https://github.com/dbdefault"><img src="https://github.com/dbdefault.png?size=100" width="64" height="64" alt="dbdefault"><br><sub>dbdefault</sub></a></td>
  </tr>
</table>
