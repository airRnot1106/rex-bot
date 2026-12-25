{
  description = "rex-bot: approve what your Hermes bots ask for, and talk to them, in a Rex pane";

  inputs = {
    flake-utils.url = "github:numtide/flake-utils";
    git-hooks = {
      url = "github:cachix/git-hooks.nix";
      inputs.nixpkgs.follows = "nixpkgs";
    };
    nixpkgs.url = "github:NixOS/nixpkgs/nixpkgs-unstable";
    treefmt-nix = {
      url = "github:numtide/treefmt-nix";
      inputs.nixpkgs.follows = "nixpkgs";
    };
  };

  outputs =
    {
      self,
      nixpkgs,
      flake-utils,
      git-hooks,
      treefmt-nix,
    }:
    flake-utils.lib.eachDefaultSystem (
      system:
      let
        pkgs = nixpkgs.legacyPackages.${system};
        inherit (nixpkgs.lib) fileset getExe importJSON;

        treefmt = treefmt-nix.lib.evalModule pkgs {
          projectRootFile = "flake.nix";
          programs.nixfmt.enable = true;
          programs.stylua.enable = true;
          programs.shfmt.enable = true;
        };
        hooks = git-hooks.lib.${system}.run {
          src = self;
          hooks = {
            treefmt = {
              enable = true;
              package = treefmt.config.build.wrapper;
            };
            luacheck.enable = true;
            shellcheck = {
              enable = true;
              excludes = [ "^\\.envrc$" ];
            };
            gitleaks.enable = true;
            jactionlint = {
              enable = true;
              entry = "${getExe pkgs.jactionlint} --shellcheck=${getExe pkgs.shellcheck}";
              files = "^\\.github/workflows/";
              types = [ "yaml" ];
            };
          };
        };
      in
      {
        packages = rec {
          rex-bot = pkgs.stdenvNoCC.mkDerivation {
            pname = "rex-bot";
            inherit (importJSON ./package.json) version;
            src = fileset.toSource {
              root = ./.;
              fileset = fileset.unions [
                ./format.md
                ./lua
                ./package.json
                ./src
              ];
            };
            nativeBuildInputs = [ pkgs.makeWrapper ];
            dontBuild = true;
            dontConfigure = true;
            # lua/ goes on Rex's package.path, and format.md into the instructions of the bots
            installPhase = ''
              runHook preInstall
              mkdir -p "$out/share/rex-bot"
              cp -r format.md lua package.json src "$out/share/rex-bot/"
              makeWrapper ${getExe pkgs.nodejs_24} "$out/bin/rex-bot" \
                --add-flags "$out/share/rex-bot/src/cli.ts"
              runHook postInstall
            '';
            meta = {
              description = "Approve what your Hermes bots ask for, and talk to them, in a Rex pane";
              mainProgram = "rex-bot";
            };
          };
          default = rex-bot;
        };

        formatter = treefmt.config.build.wrapper;

        checks = {
          formatting = treefmt.config.build.check self;
          git-hooks = hooks;
          tests =
            pkgs.runCommand "rex-bot-tests"
              {
                nativeBuildInputs = [
                  pkgs.nodejs_24
                  pkgs.sqlite
                  pkgs.luajit
                  pkgs.git
                ];
              }
              ''
                cp -r ${self} rex-bot
                chmod -R u+w rex-bot
                cd rex-bot
                export HOME="$TMPDIR"
                node --test
                for test in test/*.test.lua; do luajit "$test"; done
                touch "$out"
              '';
        };

        devShells = {
          default = pkgs.mkShell {
            inherit (hooks) shellHook;
            packages = [
              treefmt.config.build.wrapper
              pkgs.luaPackages.luacheck
              pkgs.lua-language-server
            ];
          };
        };
      }
    );
}
