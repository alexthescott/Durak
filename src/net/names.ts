import type { RandomInt } from '../engine/cards'

/** First names for computer players, from wherever people play cards. */
export const BOT_NAMES: readonly string[] = `
  Aaliyah Aarav Aatos Abeba Abebe Ade Adela Adele Aditi Adwoa Afanasy Agafya Agatha Agnes Agnieszka Agustin Ahmet
  Aidan Aidar Aiko Aino Aizhan Ajda Akiko Akim Akira Akosua Alba Aleksandra Alena Alessandro Alessia Alice Aliki
  Alin Aline Alisher Allegra Alonso Alvaro Alyona Ama Amal Amparo Anatoly Andrei Andrej Andres Andriy Angelina Ani
  Aniko Ankica Anneke Annelise Annika Annikki Antero Antje Anton Antonio Anya Aoife Apostolos Araksi Ararat Archie
  Arina Aris Arjun Arkady Arman Armen Arpine Artashes Arthur Asami Ase Asen Assunta Asta Astghik Audrey Aurelien
  Averky Avi Avtandil Ayanda Aylin Ayse Azamat Babajide Baiba Bao Baptiste Barbara Baris Bartek Bartolome Basil
  Basile Batu Bayarmaa Beka Bekzat Bela Belen Bella Benedetto Benedita Benoit Bertrand Beryl Bessie Bettina Bianca
  Bilyana Birute Bjorn Blanka Boaz Bogdana Boglarka Bohdana Boris Boryana Bostjan Bozena Bram Branka Branko
  Bridget Brigid Britta Burak Callum Camelia Carmen Catalin Catriona Cecil Cedric Cees Cem Cesare Chen Chidi Chike
  Chioma Christos Chrysa Ciara Clara Claude Clifford Concetta Cordelia Corinne Corrie Costel Czeslaw Daan Dagmar
  Dalia Dalibor Dalya Dan Danica Daniyar Darius Dariusz Davor Deirdre Dejan Demyan Denes Deniz Desislava Despina
  Detlef Dev Diana Diarmuid Diego Dieter Dilek Dimitris Dina Dinara Dirk Divya Dmitri Dmytro Doina Dolores Donal
  Donatella Dragana Drazen Dunja Eamon Ebru Edgar Edgars Edit Edith Edmond Edna Eduardo Edwin Eerik Eero Eeva Efua
  Egle Eila Einar Eitan Ekaterina Eleanor Eleonora Elfriede Elisa Eliska Elodie Elvira Elzbieta Emelyan Emiko
  Emilio Enrique Erlan Ernst Eshe Esteban Ethel Euan Eugenia Eva Evdokia Evija Ewa Fabien Faisal Fang Farah Farid
  Fatima Feliks Felipe Felix Femi Ferdinand Fergus Feride Fernand Fernanda Filippo Finn Fiona Fionnuala Fleur
  Florence Florent Floris Folake Fotini Francesca Franco Francois Franek Frantisek Freida Freja Fumiko Galina
  Garegin Gareth Gediminas Geertje Gela Gemma Gennady Gerard Gergana Gerhard German Gertrude Gheorghe Giacomo
  Gianni Giannis Giga Gijs Ginevra Gints Giovanni Gladys Glafira Golda Gonzalo Gordana Grainne Grazyna Griet
  Gudrun Gul Gulchehra Gulnara Guna Gunilla Gunnar Gunther Gustav Gustavo Gyula Habiba Hadi Hakki Hakob Halina
  Hamid Hamza Hanako Hanneke Hannu Harald Harriet Haruka Hasmik Hatice Hattie Hector Hedda Heinz Helmi Helmut
  Hendrik Hendrikus Henri Henrik Henrique Hester Hideo Hilda Hilkka Hiroshi Holger Homer Hong Honza Horace Hristo
  Hrvoje Hryhoriy Hubert Hui Humphrey Iain Ida Ignacio Ignat Ilaria Ilya Imani Imogen Indira Ineke Ines Inese Inga
  Inge Ingrid Inkeri Innokenty Ioanna Iona Ira Irakli Irena Irina Iris Irma Iryna Isla Istvan Itzik Iulian Ivan
  Ivanka Ivar Ivaylo Ivica Ivy Iwona Izabela Jabari Jacek Jadwiga Janez Janneke Janos Janusz Jari Jarmila Jaromir
  Jasna Jasper Javier Jeanne Jerzy Jian Jimena Jiri Jiwoo Joana Joao Jolanta Jorgen Josephine Josie Josip Jovan
  Juana Juhan Jukka Julio Jun Jurgen Jurgis Kaarlo Kabir Kadri Kalev Kalle Kalliope Kalman Kamil Kamila Karel Kari
  Karin Karina Karol Karoly Katalin Katarina Katerina Katri Katrijn Kazimierz Kazuo Kemal Kenji Kerem Kersti
  Ketevan Khadija Kieran Kira Kiran Klara Klaus Klavdia Koen Kostas Kostya Kristjan Krzysztof Ksenia Kveta Kwame
  Kyriaki Ladislav Lahja Lali Laure Laurent Laurentiu Lauri Lavinia Lazar Leandro Leelo Leif Lela Lembit Lena
  Leonor Leopold Lesya Leszek Lev Libuse Lidia Lieke Liga Liisa Lilia Lilla Lina Linas Ling Lionel Liviu Ljiljana
  Loic Lojze Lola Lorcan Lotte Lourdes Lucia Luciano Lucie Lucille Ludmila Luigi Luisa Lukasz Luminita Lusine Luz
  Lyubomir Lyudmila Lyudmyla Maarja Maarten Macarena Maddalena Madeleine Mafalda Magda Magdolna Magnus Mairead
  Maka Makena Makoto Maksim Malgorzata Malika Malka Malwina Manana Mandla Manfred Manon Manuela Mara Marat
  Marcella Marcello Marcin Marek Maren Margarete Margarita Margaux Marguerite Marianne Marija Marijke Marika
  Mariko Mario Marisol Mariya Marjatta Markku Maroula Marta Martin Martina Marzena Masao Mate Mateusz Mathieu
  Mathilde Mati Matilde Matjaz Matryona Matteo Matthias Matti Matyas Mavis Maxime Meera Mehmet Meltem Mendel
  Mercedes Merja Michaela Michiko Mieke Miguel Mihaela Mikhail Mikkel Miklos Mila Milena Miloslav Milutin
  Mindaugas Ming Minho Minji Minna Mira Mirela Miriam Mirjana Miron Misha Mohan Moira Momir Mona Monique
  Montserrat Moshe Mstislav Murat Nadia Naira Nana Nanna Naoko Narine Nasser Nastya Natalia Nataliya Natasa Natela
  Naum Naveen Nayden Nel Nenad Neringa Nevena Ngozi Niall Niamh Nicolas Nikita Nils Nina Ning Nives Noboru Nomsa
  Nonna Noor Noriko Norman Nour Nunzio Nurlan Obi Octavian Odette Odile Oksana Ola Olaf Oleg Olena Olga Olivier
  Olli Olof Omar Orazio Orhan Orla Ornella Osamu Osip Oskar Osman Otabek Otar Otis Outi Oyuna Ozlem Paavo Padma
  Paloma Panos Paquita Paulina Pavla Pearl Pekka Penelope Penka Pentti Percy Peteris Petra Petya Philippe Pieter
  Piotr Piret Pirkko Polona Praskovya Premysl Priit Prokhor Qiang Qing Queenie Quentin Rada Rade Radek Radha Radka
  Radmila Radu Rafal Raija Raimonds Rainer Raivo Rajesh Rajko Ralph Ramon Rania Rasa Rasha Rashid Ravi Razvan Reet
  Reginald Reijo Reka Remy Renate Renato Renee Rens Riccardo Riina Riitta Risto Rita Roberto Rocco Rodion Rok
  Roksolana Rolf Roman Roos Rory Rosalia Rosalind Rosalinda Rosanna Rosemarie Rositsa Rowena Roxana Rudi Rui
  Rupert Rustam Ruza Ryo Sachiko Saija Sakura Salim Salome Sami Samira Sana Sandor Sandrine Sanita Sanja Sanjay
  Sanne Santiago Sanzhar Sargis Sarka Sasha Saveliy Savva Sayuri Sean Sebastien Selim Seojun Serena Sergei Serkan
  Sherzod Shigeru Shira Shlomo Shoshana Shota Shushan Sidney Sigrid Sigurd Siim Silke Silvio Simona Simone Siobhan
  Sipho Sirje Sirkka Sisko Sita Sladjana Slava Slobodan Snezana Sofia Solomiya Solveig Sonya Soren Sorin Sorina
  Soyeon Spela Stanislav Stanislava Stavroula Stefania Stela Sten Stipe Stoyan Sungmin Sunita Suresh Suzanne Sven
  Svetlana Synnove Tadeusz Taeyang Tamas Tamuna Tanel Tao Taras Tatsuo Tautvydas Tendai Teodora Teresa Teresina
  Teresinha Terez Tess Thabo Thandi Thanos Themba Therese Thibault Thierry Tiago Tiina Tikhon Timea Tina Tinatin
  Tobias Todor Tomasz Tomislav Tonya Tor Torunn Toshiro Tove Traudl Trinidad Trude Tuomas Tuula Tyyne Tzvi Uldis
  Ulf Ulla Ulugbek Una Uri Uros Ursa Urszula Uta Uwe Vahan Vakhtang Valdis Valentin Valeria Valerie Valery Vardan
  Vasile Vasiliki Vasily Vasya Vazha Vedran Veikko Velina Veljko Venya Vera Veronica Vesela Vesna Vicente Vida
  Viggo Vijay Vikram Vilem Vincenzo Virve Vitaly Vittoria Vittorio Vlad Vojtech Volodymyr Voula Vsevolod Walid
  Walter Wanjiru Werner Wilbur Wilhelm Wislawa Witold Wojtek Wolfgang Wouter Yana Yaryna Yasemin Yegor Yelena
  Yerlan Yevgeny Yevhen Ying Yordanka Yossi Youngho Youssef Yuki Yulia Yumi Yuri Yves Yvonne Zarina Zarko Zdenek
  Zehra Zelda Zeljko Zina Zinovy Zivko Zlata Zofia Zoltan Zoya Zsofia Zuberi Zurab
`.trim().split(/\s+/)

/** A name nobody in the room has yet, chosen at random. */
export function botName(taken: readonly string[], random: RandomInt): string {
  const used = new Set(taken.map((n) => n.toLowerCase()))
  const free = BOT_NAMES.filter((n) => !used.has(n.toLowerCase()))
  return free[random(free.length)]!
}
